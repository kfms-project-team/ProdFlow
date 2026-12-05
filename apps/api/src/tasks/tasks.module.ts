import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { AuthModule, AuthRequest, Roles, SessionGuard } from '../auth/auth.module';
import { DatabaseService } from '../database/database.module';
import { ListQuery } from '../projects/projects.module';

const idPattern = /^[1-9][0-9]{0,18}$/;
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

function recordId(value: string, label = 'identyfikator') {
  if (!idPattern.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new BadRequestException(`Nieprawidłowy ${label}.`);
  }
  return value;
}

export class CreateTaskDto {
  @ApiProperty() @IsString() @Matches(idPattern) projectId!: string;
  @ApiProperty() @IsString() @Matches(idPattern) workstationId!: string;
  @ApiProperty({ example: 'Montaż elementu' })
  @trim()
  @IsString()
  @Length(1, 150)
  name!: string;
  @ApiPropertyOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @trim()
  @IsString()
  @MaxLength(5000)
  description?: string;
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  sequenceNo!: number;
  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  plannedMinutes = 0;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsISO8601()
  dueAt?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsISO8601()
  dueDate?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  employeeIds?: string[];
}

export class EditTaskDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(idPattern) projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(idPattern) workstationId?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @trim()
  @IsString()
  @Length(1, 150)
  name?: string;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @trim()
  @IsString()
  @MaxLength(5000)
  description?: string | null;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000)
  sequenceNo?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100000)
  plannedMinutes?: number;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsISO8601()
  dueAt?: string | null;
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsISO8601()
  dueDate?: string | null;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  employeeIds?: string[];
}

export class TaskStatusDto {
  @ApiProperty({ enum: ['planned', 'in_progress', 'blocked', 'completed', 'cancelled'] })
  @IsIn(['planned', 'in_progress', 'blocked', 'completed', 'cancelled'])
  status!: 'planned' | 'in_progress' | 'blocked' | 'completed' | 'cancelled';
}

export class TaskAssignmentsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  employeeIds!: string[];
}

@Injectable()
export class TasksService {
  constructor(private readonly db: DatabaseService) {}

  private async getTask(tx: any, id: string) {
    const row = (
      await tx.query(
        `SELECT t.*, p.project_number, p.name AS project_name, s.name AS workstation_name
         FROM tasks t JOIN projects p ON p.id=t.project_id JOIN workstations s ON s.id=t.workstation_id
         WHERE t.id=$1`,
        [id],
      )
    ).rows[0];
    if (!row) throw new NotFoundException('Nie znaleziono zadania.');
    return row;
  }

  private async replaceAssignments(tx: any, taskId: string, employeeIds: string[], actorId: string) {
    const unique = [...new Set(employeeIds.map((id) => recordId(id, 'identyfikator pracownika')))];
    await tx.query(
      'UPDATE task_assignments SET unassigned_at=CURRENT_TIMESTAMP WHERE task_id=$1 AND unassigned_at IS NULL',
      [taskId],
    );
    for (const employeeId of unique) {
      const employee = (
        await tx.query(
          'SELECT id FROM employees WHERE id=$1 AND is_active FOR KEY SHARE',
          [employeeId],
        )
      ).rows[0];
      if (!employee)
        throw new BadRequestException('Wybrano nieaktywnego lub nieistniejącego pracownika.');
      await tx.query(
        'INSERT INTO task_assignments(task_id,employee_id,assigned_by_id) VALUES ($1,$2,$3)',
        [taskId, employeeId, actorId],
      );
    }
  }

  async create(dto: CreateTaskDto, actorId: string) {
    const projectId = recordId(dto.projectId, 'identyfikator zlecenia');
    const workstationId = recordId(dto.workstationId, 'identyfikator stanowiska');
    const employeeIds = dto.employeeIds ?? [];
    const dueAt = dto.dueAt ?? dto.dueDate ?? null;
    try {
      return await this.db.transaction(async (tx) => {
        const project = (await tx.query('SELECT id FROM projects WHERE id=$1', [projectId])).rows[0];
        if (!project) throw new BadRequestException('Wybrane zlecenie nie istnieje.');
        const workstation = (
          await tx.query('SELECT id FROM workstations WHERE id=$1 AND is_active', [workstationId])
        ).rows[0];
        if (!workstation) throw new BadRequestException('Wybrane stanowisko nie istnieje.');
        const task = (
          await tx.query(
            `INSERT INTO tasks(project_id,workstation_id,name,description,sequence_no,planned_minutes,due_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             RETURNING id::text,project_id::text,workstation_id::text,name,description,sequence_no,status,
               planned_minutes,due_at::text`,
            [projectId, workstationId, dto.name, dto.description || null, dto.sequenceNo, dto.plannedMinutes, dueAt],
          )
        ).rows[0];
        await this.replaceAssignments(tx, task.id, employeeIds, actorId);
        await tx.query(
          `INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,new_data)
           VALUES ($1,'task.create','task',$2,$3::jsonb)`,
          [actorId, task.id, JSON.stringify({ ...task, employeeIds })],
        );
        return task;
      });
    } catch (error) {
      const dbError = error as { code?: string };
      if (dbError.code === '23505')
        throw new ConflictException('Zadanie o tej kolejności już istnieje w zleceniu.');
      throw error;
    }
  }

  async edit(id: string, dto: EditTaskDto, actorId: string) {
    const taskId = recordId(id, 'identyfikator zadania');
    try {
      return await this.db.transaction(async (tx) => {
        const before = await this.getTask(tx, taskId);
        const projectId = dto.projectId ? recordId(dto.projectId, 'identyfikator zlecenia') : before.project_id;
        const workstationId = dto.workstationId
          ? recordId(dto.workstationId, 'identyfikator stanowiska')
          : before.workstation_id;
        if (dto.projectId) {
          if (!(await tx.query('SELECT id FROM projects WHERE id=$1', [projectId])).rows[0])
            throw new BadRequestException('Wybrane zlecenie nie istnieje.');
        }
        if (dto.workstationId) {
          if (!(await tx.query('SELECT id FROM workstations WHERE id=$1 AND is_active', [workstationId])).rows[0])
            throw new BadRequestException('Wybrane stanowisko nie istnieje.');
        }
        const dueAt =
          dto.dueAt !== undefined ? dto.dueAt : dto.dueDate !== undefined ? dto.dueDate : before.due_at;
        const task = (
          await tx.query(
            `UPDATE tasks SET
               project_id=$2, workstation_id=$3, name=$4, description=$5, sequence_no=$6,
               planned_minutes=$7, due_at=$8
             WHERE id=$1
             RETURNING id::text,project_id::text,workstation_id::text,name,description,sequence_no,status,
               planned_minutes,due_at::text`,
            [
              taskId,
              projectId,
              workstationId,
              dto.name ?? before.name,
              dto.description !== undefined ? dto.description : before.description,
              dto.sequenceNo ?? before.sequence_no,
              dto.plannedMinutes ?? before.planned_minutes,
              dueAt,
            ],
          )
        ).rows[0];
        if (dto.employeeIds) await this.replaceAssignments(tx, taskId, dto.employeeIds, actorId);
        await tx.query(
          `INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,old_data,new_data)
           VALUES ($1,'task.edit','task',$2,$3::jsonb,$4::jsonb)`,
          [actorId, taskId, JSON.stringify(before), JSON.stringify(task)],
        );
        return task;
      });
    } catch (error) {
      const dbError = error as { code?: string };
      if (dbError.code === '23505')
        throw new ConflictException('Zadanie o tej kolejności już istnieje w zleceniu.');
      throw error;
    }
  }

  async setStatus(id: string, dto: TaskStatusDto, actorId: string) {
    const taskId = recordId(id, 'identyfikator zadania');
    return this.db.transaction(async (tx) => {
      const before = await this.getTask(tx, taskId);
      const task = (
        await tx.query(
          `UPDATE tasks SET status=$2, completed_at=CASE WHEN $3::boolean THEN CURRENT_TIMESTAMP ELSE NULL END
           WHERE id=$1
           RETURNING id::text,name,status,completed_at::text`,
          [taskId, dto.status, dto.status === 'completed'],
        )
      ).rows[0];
      await tx.query(
        `INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,old_data,new_data)
         VALUES ($1,'task.status','task',$2,$3::jsonb,$4::jsonb)`,
        [actorId, taskId, JSON.stringify({ status: before.status }), JSON.stringify(task)],
      );
      return task;
    });
  }

  async assign(id: string, dto: TaskAssignmentsDto, actorId: string) {
    const taskId = recordId(id, 'identyfikator zadania');
    return this.db.transaction(async (tx) => {
      await this.getTask(tx, taskId);
      await this.replaceAssignments(tx, taskId, dto.employeeIds, actorId);
      await tx.query(
        `INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,new_data)
         VALUES ($1,'task.assign','task',$2,$3::jsonb)`,
        [actorId, taskId, JSON.stringify({ employeeIds: dto.employeeIds })],
      );
      return { ok: true };
    });
  }

  async workstations() {
    return (
      await this.db.query(
        'SELECT id::text,code,name,description,location FROM workstations WHERE is_active ORDER BY lower(name),id',
      )
    ).rows;
  }
}
@Controller('tasks')
@ApiTags('Zadania')
@ApiCookieAuth()
@UseGuards(SessionGuard)
export class TasksController {
  constructor(
    private readonly db: DatabaseService,
    private readonly service: TasksService,
  ) {}
  @Get() async list(@Req() req: AuthRequest, @Query() q: ListQuery) {
    const worker = req.user.role === 'worker';
    return (
      await this.db.query(
        `SELECT t.id::text,t.project_id::text,t.workstation_id::text,t.name,t.description,
      t.status,t.sequence_no,t.planned_minutes,t.due_at::text,
      p.project_number,p.name AS project_name,s.name AS workstation_name,
      COALESCE((SELECT floor(sum(EXTRACT(epoch FROM (COALESCE(w.ended_at,CURRENT_TIMESTAMP)-w.started_at)))/60)
        FROM work_sessions w WHERE w.task_id=t.id AND ($1::boolean=false OR w.employee_id=$2::bigint)),0)::int AS actual_minutes,
      COALESCE((SELECT string_agg(u.first_name || ' ' || u.last_name, ', ' ORDER BY u.last_name)
        FROM task_assignments a JOIN employees e ON e.id=a.employee_id JOIN accounts_user u ON u.id=e.user_id
        WHERE a.task_id=t.id AND a.unassigned_at IS NULL AND ($1::boolean=false OR a.employee_id=$2::bigint)),'') AS assignees,
      COALESCE((SELECT string_agg(a.employee_id::text, ',' ORDER BY a.employee_id)
        FROM task_assignments a WHERE a.task_id=t.id AND a.unassigned_at IS NULL),'') AS assignee_ids
      FROM tasks t JOIN projects p ON p.id=t.project_id JOIN workstations s ON s.id=t.workstation_id
      WHERE $1::boolean=false OR EXISTS (SELECT 1 FROM task_assignments mine WHERE mine.task_id=t.id AND mine.employee_id=$2::bigint AND mine.unassigned_at IS NULL)
      ORDER BY p.id DESC,t.sequence_no LIMIT $3 OFFSET $4`,
        [worker, req.user.employeeId, q.limit, q.offset],
      )
    ).rows;
  }
  @Get('workstations')
  @Roles('manager', 'admin')
  workstations() {
    return this.service.workstations();
  }
  @Post()
  @Roles('manager', 'admin')
  create(@Body() dto: CreateTaskDto, @Req() req: AuthRequest) {
    return this.service.create(dto, req.user.id);
  }
  @Put(':id')
  @Roles('manager', 'admin')
  edit(@Param('id') id: string, @Body() dto: EditTaskDto, @Req() req: AuthRequest) {
    return this.service.edit(id, dto, req.user.id);
  }
  @Patch(':id')
  @Roles('manager', 'admin')
  patch(@Param('id') id: string, @Body() dto: EditTaskDto, @Req() req: AuthRequest) {
    return this.service.edit(id, dto, req.user.id);
  }
  @Patch(':id/status')
  @Roles('manager', 'admin')
  setStatus(
    @Param('id') id: string,
    @Body() dto: TaskStatusDto,
    @Req() req: AuthRequest,
  ) {
    return this.service.setStatus(id, dto, req.user.id);
  }
  @Put(':id/assignments')
  @Roles('manager', 'admin')
  assign(@Param('id') id: string, @Body() dto: TaskAssignmentsDto, @Req() req: AuthRequest) {
    return this.service.assign(id, dto, req.user.id);
  }
  @Post(':id/assignments')
  @Roles('manager', 'admin')
  postAssign(@Param('id') id: string, @Body() dto: TaskAssignmentsDto, @Req() req: AuthRequest) {
    return this.service.assign(id, dto, req.user.id);
  }
}
@Module({ imports: [AuthModule], providers: [TasksService], controllers: [TasksController] })
export class TasksModule {}
