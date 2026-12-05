import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsString, Length, Matches, MaxLength, ValidateIf } from 'class-validator';
import { ListQuery } from '../projects/projects.module';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const whenProvided = () => ValidateIf((_object, value) => value !== undefined);
const idPattern = /^[1-9][0-9]{0,18}$/;

export function employeeModuleId(value: string) {
  if (!idPattern.test(value) || BigInt(value) > 9223372036854775807n) {
    throw new BadRequestException('Nieprawidłowy identyfikator.');
  }
  return value;
}

export class EmployeeListQuery extends ListQuery {
  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @MaxLength(150)
  search?: string;

  @ApiPropertyOptional({ enum: ['active', 'inactive'] })
  @whenProvided()
  @IsIn(['active', 'inactive'])
  status?: 'active' | 'inactive';

  @ApiPropertyOptional()
  @whenProvided()
  @IsString()
  @Matches(idPattern)
  teamId?: string;
}

class EmployeeFields {
  @ApiProperty({ example: 'PF-001' })
  @trim()
  @IsString()
  @Length(1, 20)
  employeeNumber!: string;

  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @MaxLength(80)
  position?: string;

  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsString()
  @Matches(idPattern)
  teamId?: string | null;

  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @Length(1, 100)
  newTeamName?: string;
}

export class CreateEmployeeDto extends EmployeeFields {
  @ApiProperty()
  @trim()
  @IsString()
  @Length(1, 150)
  username!: string;

  @ApiPropertyOptional({ format: 'password', minLength: 12, writeOnly: true })
  @whenProvided()
  @IsString()
  @Length(12, 256)
  password?: string;

  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @Length(1, 150)
  firstName?: string;

  @ApiPropertyOptional()
  @whenProvided()
  @trim()
  @IsString()
  @Length(1, 150)
  lastName?: string;
}

export class EditEmployeeDto extends EmployeeFields {
  @ApiProperty()
  @trim()
  @IsString()
  @Length(1, 150)
  firstName!: string;

  @ApiProperty()
  @trim()
  @IsString()
  @Length(1, 150)
  lastName!: string;
}

export class EmployeeActivityDto {
  @ApiProperty()
  @IsBoolean()
  active!: boolean;
}
