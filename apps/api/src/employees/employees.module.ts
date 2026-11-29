import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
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
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { Employee, EmployeePage, Team } from '@prodflow/contracts';
import { hashPassword, SqlClient } from '@prodflow/database';
import { AuthModule, AuthRequest, Roles, SessionGuard } from '../auth/auth.module';
import { DatabaseService } from '../database/database.module';
import {
  CreateEmployeeDto,
  EditEmployeeDto,
  EmployeeActivityDto,
  EmployeeListQuery,
  employeeModuleId,
} from './employees.dto';

const selectEmployee = `SELECT e.id::text, e.employee_number AS "employeeNumber",
  u.id::text AS "userId", u.first_name AS "firstName", u.last_name AS "lastName", u.username,
  e.position, e.phone, e.team_id::text AS "teamId", t.name AS "teamName",
  (e.is_active AND u.is_active) AS active, e.is_active AS "employeeActive",
  u.is_active AS "accountActive", (u.role = 'worker' AND NOT u.is_staff AND NOT u.is_superuser) AS manageable
  FROM employees e JOIN accounts_user u ON u.id = e.user_id LEFT JOIN teams t ON t.id = e.team_id`;

type EmployeeRow = Employee & { userId: string; employeeActive: boolean; accountActive: boolean };

function publicEmployee({ userId, employeeActive, accountActive, ...employee }: EmployeeRow) {
  return employee;
}

function handleConflict(error: unknown): never {
  const dbError = error as { code?: string; constraint?: string };
  if (dbError?.code === '23505') {
    const messages: Record<string, string> = {
      accounts_user_username_key: 'Konto o tym loginie już istnieje.',
      employees_user_id_key: 'To konto jest już powiązane z pracownikiem.',
      employees_employee_number_key: 'Numer pracownika jest już zajęty.',
      teams_name_key: 'Zespół o tej nazwie już istnieje. Wybierz go z listy.',
    };
    throw new ConflictException(messages[dbError.constraint ?? ''] ?? 'Taki rekord już istnieje.');
  }
  throw error;
}

@Injectable()
class EmployeesService {
  constructor(private readonly db: DatabaseService) {}

  async list(query: EmployeeListQuery): Promise<EmployeePage> {
    const active = query.status === undefined ? null : query.status === 'active';
    const rows = (
      await this.db.query<EmployeeRow>(
        `${selectEmployee}
         WHERE ($1::text = '' OR strpos(lower(concat_ws(' ', u.first_name, u.last_name,
           e.employee_number, u.username, e.position, t.name)), lower($1)) > 0)
           AND ($2::boolean IS NULL OR (e.is_active AND u.is_active) = $2)
           AND ($3::bigint IS NULL OR e.team_id = $3)
         ORDER BY lower(u.last_name), lower(u.first_name), e.id
         LIMIT $4 OFFSET $5`,
        [
          query.search ?? '',
          active,
          query.teamId ? employeeModuleId(query.teamId) : null,
          query.limit + 1,
          query.offset,
        ],
      )
    ).rows;
    return {
      employees: rows.slice(0, query.limit).map(publicEmployee),
      hasMore: rows.length > query.limit,
    };
  }

  async teams(): Promise<Team[]> {
    return (await this.db.query<Team>('SELECT id::text, name FROM teams ORDER BY lower(name), id'))
      .rows;
  }

  private async get(tx: SqlClient, id: string, lock = false) {
    const row = (
      await tx.query<EmployeeRow>(
        `${selectEmployee} WHERE e.id = $1 ${lock ? 'FOR UPDATE OF e, u' : ''}`,
        [id],
      )
    ).rows[0];
    if (!row) throw new NotFoundException('Nie znaleziono pracownika.');
    return row;
  }

  private async resolveTeam(tx: SqlClient, dto: CreateEmployeeDto | EditEmployeeDto) {
    if (dto.newTeamName) {
      if (dto.teamId) throw new BadRequestException('Wybierz zespół lub podaj nazwę nowego.');
      return (
        await tx.query<{ id: string }>('INSERT INTO teams(name) VALUES ($1) RETURNING id::text', [
          dto.newTeamName,
        ])
      ).rows[0].id;
    }
    if (!dto.teamId) return null;
    const teamId = employeeModuleId(dto.teamId);
    const found = (await tx.query('SELECT id FROM teams WHERE id = $1 FOR KEY SHARE', [teamId]))
      .rows[0];
    if (!found) throw new BadRequestException('Wybrany zespół nie istnieje.');
    return teamId;
  }

  private async audit(
    tx: SqlClient,
    actorId: string,
    action: string,
    before: Employee | null,
    after: Employee,
  ) {
    await tx.query(
      `INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id, old_data, new_data)
       VALUES ($1, $2, 'employee', $3, $4::jsonb, $5::jsonb)`,
      [actorId, action, after.id, before ? JSON.stringify(before) : null, JSON.stringify(after)],
    );
  }

  async create(dto: CreateEmployeeDto, actorId: string) {
    if (dto.password && (!dto.firstName || !dto.lastName)) {
      throw new BadRequestException('Podaj imię i nazwisko dla nowego konta.');
    }
    if (!dto.password && (dto.firstName || dto.lastName)) {
      throw new BadRequestException('Dane istniejącego konta można zmienić po powiązaniu.');
    }
    const password = dto.password ? await hashPassword(dto.password) : null;
    try {
      return await this.db.transaction(async (tx) => {
        let userId: string;
        if (password) {
          userId = (
            await tx.query<{ id: string }>(
              `INSERT INTO accounts_user(username, password, first_name, last_name, role)
               VALUES ($1, $2, $3, $4, 'worker') RETURNING id::text`,
              [dto.username, password, dto.firstName, dto.lastName],
            )
          ).rows[0].id;
        } else {
          const account = (
            await tx.query<{ id: string }>(
              `SELECT id::text FROM accounts_user WHERE username = $1 AND role = 'worker'
               AND is_active AND NOT is_staff AND NOT is_superuser FOR UPDATE`,
              [dto.username],
            )
          ).rows[0];
          if (!account)
            throw new BadRequestException(
              'Nie znaleziono aktywnego konta pracownika o tym loginie.',
            );
          userId = account.id;
        }
        const teamId = await this.resolveTeam(tx, dto);
        const { id } = (
          await tx.query<{ id: string }>(
            `INSERT INTO employees(user_id, employee_number, position, phone, team_id)
             VALUES ($1, $2, $3, $4, $5) RETURNING id::text`,
            [userId, dto.employeeNumber, dto.position || null, dto.phone || null, teamId],
          )
        ).rows[0];
        const employee = publicEmployee(await this.get(tx, id));
        await this.audit(tx, actorId, 'employee.create', null, employee);
        return employee;
      });
    } catch (error) {
      handleConflict(error);
    }
  }

  async edit(id: string, dto: EditEmployeeDto, actorId: string) {
    try {
      return await this.db.transaction(async (tx) => {
        const previous = await this.get(tx, id, true);
        if (!previous.manageable)
          throw new ForbiddenException('To konto ma uprawnienia kierownika lub administratora.');
        const teamId = await this.resolveTeam(tx, dto);
        await tx.query('UPDATE accounts_user SET first_name = $2, last_name = $3 WHERE id = $1', [
          previous.userId,
          dto.firstName,
          dto.lastName,
        ]);
        await tx.query(
          'UPDATE employees SET employee_number = $2, position = $3, phone = $4, team_id = $5 WHERE id = $1',
          [id, dto.employeeNumber, dto.position || null, dto.phone || null, teamId],
        );
        const employee = publicEmployee(await this.get(tx, id));
        await this.audit(tx, actorId, 'employee.edit', publicEmployee(previous), employee);
        return employee;
      });
    } catch (error) {
      handleConflict(error);
    }
  }

  async setActive(id: string, active: boolean, actorId: string) {
    return this.db.transaction(async (tx) => {
      const previous = await this.get(tx, id, true);
      if (!previous.manageable)
        throw new ForbiddenException('To konto ma uprawnienia kierownika lub administratora.');
      if (previous.employeeActive === active && previous.accountActive === active) {
        return publicEmployee(previous);
      }
      if (!active) {
        // Close open periods at deactivation, preserving their IDs and existing finished periods.
        const { cutoff } = (
          await tx.query<{ cutoff: string }>('SELECT clock_timestamp()::text AS cutoff')
        ).rows[0];
        await tx.query(
          `UPDATE work_sessions SET ended_at = GREATEST($2::timestamptz, started_at + interval '1 microsecond'),
           end_reason = 'other' WHERE employee_id = $1 AND ended_at IS NULL`,
          [id, cutoff],
        );
        await tx.query(
          `UPDATE attendance_breaks b SET ended_at = GREATEST($2::timestamptz, b.started_at + interval '1 microsecond')
           FROM attendance_records a WHERE a.id = b.attendance_id AND a.employee_id = $1 AND b.ended_at IS NULL`,
          [id, cutoff],
        );
        await tx.query(
          `UPDATE attendance_records
           SET check_out_at = GREATEST($2::timestamptz, check_in_at + interval '1 microsecond'), version = version + 1
           WHERE employee_id = $1 AND check_out_at IS NULL`,
          [id, cutoff],
        );
        await tx.query(
          `UPDATE task_assignments SET unassigned_at = GREATEST($2::timestamptz, assigned_at + interval '1 microsecond')
           WHERE employee_id = $1 AND unassigned_at IS NULL`,
          [id, cutoff],
        );
      }
      await tx.query('UPDATE employees SET is_active = $2 WHERE id = $1', [id, active]);
      await tx.query('UPDATE accounts_user SET is_active = $2 WHERE id = $1', [
        previous.userId,
        active,
      ]);
      await tx.query('DELETE FROM auth_sessions WHERE user_id = $1', [previous.userId]);
      const employee = publicEmployee(await this.get(tx, id));
      await this.audit(
        tx,
        actorId,
        active ? 'employee.activate' : 'employee.deactivate',
        publicEmployee(previous),
        employee,
      );
      return employee;
    });
  }
}

@ApiTags('Pracownicy')
@ApiCookieAuth()
@Controller('employees')
@UseGuards(SessionGuard)
@Roles('manager', 'admin')
class EmployeesController {
  constructor(private readonly service: EmployeesService) {}

  @Get() list(@Query() query: EmployeeListQuery) {
    return this.service.list(query);
  }

  @Get('teams') teams() {
    return this.service.teams();
  }

  @Post() create(@Body() dto: CreateEmployeeDto, @Req() req: AuthRequest) {
    return this.service.create(dto, req.user.id);
  }

  @Put(':id') edit(@Param('id') id: string, @Body() dto: EditEmployeeDto, @Req() req: AuthRequest) {
    return this.service.edit(employeeModuleId(id), dto, req.user.id);
  }

  @Patch(':id/activity') setActive(
    @Param('id') id: string,
    @Body() dto: EmployeeActivityDto,
    @Req() req: AuthRequest,
  ) {
    return this.service.setActive(employeeModuleId(id), dto.active, req.user.id);
  }
}

@Module({
  imports: [AuthModule],
  controllers: [EmployeesController],
  providers: [EmployeesService],
})
export class EmployeesModule {}
