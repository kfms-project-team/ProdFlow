-- Serialize new operational records with employee deactivation, also for future modules.
CREATE FUNCTION require_active_employee() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_employee bigint;
  active boolean;
BEGIN
  IF TG_TABLE_NAME = 'attendance_breaks' THEN
    IF TG_OP = 'UPDATE' AND NEW.attendance_id = OLD.attendance_id THEN
      RETURN NEW;
    END IF;
    SELECT employee_id INTO target_employee FROM attendance_records WHERE id = NEW.attendance_id;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.employee_id = OLD.employee_id THEN
      RETURN NEW;
    END IF;
    target_employee := NEW.employee_id;
  END IF;

  SELECT e.is_active AND u.is_active INTO active
  FROM employees e JOIN accounts_user u ON u.id = e.user_id
  WHERE e.id = target_employee
  FOR SHARE OF e;

  IF active IS FALSE THEN
    RAISE EXCEPTION 'Employee is inactive'
      USING ERRCODE = '23514', CONSTRAINT = 'ck_operation_employee_active';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_assignment_employee_active
  BEFORE INSERT OR UPDATE OF employee_id ON task_assignments
  FOR EACH ROW EXECUTE FUNCTION require_active_employee();

CREATE TRIGGER attendance_employee_active
  BEFORE INSERT OR UPDATE OF employee_id ON attendance_records
  FOR EACH ROW EXECUTE FUNCTION require_active_employee();

CREATE TRIGGER work_session_employee_active
  BEFORE INSERT OR UPDATE OF employee_id ON work_sessions
  FOR EACH ROW EXECUTE FUNCTION require_active_employee();

CREATE TRIGGER attendance_break_employee_active
  BEFORE INSERT OR UPDATE OF attendance_id ON attendance_breaks
  FOR EACH ROW EXECUTE FUNCTION require_active_employee();
