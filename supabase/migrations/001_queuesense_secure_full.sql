-- ==============================================================================
-- QueueSense AI — Complete Hardened PostgreSQL Schema (Zero Plaintext Passwords)
-- Ready to apply on any fresh Supabase Free Tier project.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Private helper schema (not exposed via PostgREST)
CREATE SCHEMA IF NOT EXISTS private;

-- 1. DEPARTMENTS
CREATE TABLE IF NOT EXISTS public.departments (
  id TEXT PRIMARY KEY CHECK (id ~ '^[A-Z0-9_]{2,30}$'),
  name TEXT NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 2 AND 150),
  code TEXT NOT NULL UNIQUE CHECK (char_length(code) BETWEEN 1 AND 20),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.departments (id, name, code) VALUES
  ('DEPT_CS', 'Computer Science & Engineering', 'CSE'),
  ('DEPT_IT', 'Information Technology', 'IT'),
  ('DEPT_AI', 'Artificial Intelligence & Data Science', 'AI&DS'),
  ('DEPT_EC', 'Electronics & Communication Engineering', 'ECE'),
  ('DEPT_EE', 'Electrical & Electronics Engineering', 'EEE'),
  ('DEPT_BT', 'Biotechnology', 'BIOTECH'),
  ('DEPT_BM', 'Biomedical Engineering', 'BME'),
  ('DEPT_ME', 'Mechanical Engineering', 'MECH'),
  ('DEPT_CE', 'Civil Engineering', 'CIVIL'),
  ('DEPT_CH', 'Chemical Engineering', 'CHEM'),
  ('DEPT_RA', 'Robotics & Automation', 'ROBOTICS'),
  ('DEPT_MBA', 'Management Studies', 'MBA')
ON CONFLICT (id) DO NOTHING;

-- 2. PROFILES (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'student')),
  full_name TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 150),
  email TEXT,
  avatar_url TEXT,
  login_id TEXT,
  department TEXT DEFAULT 'Campus Security & Discipline',
  institution TEXT DEFAULT 'Saveetha Engineering College',
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_role_login_id_key UNIQUE (role, login_id)
);

-- 3. STUDENTS
CREATE TABLE IF NOT EXISTS public.students (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  register_number TEXT NOT NULL UNIQUE CHECK (register_number ~ '^[A-Za-z0-9]{4,30}$'),
  username TEXT,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 150),
  department_id TEXT NOT NULL REFERENCES public.departments(id) ON UPDATE CASCADE,
  email TEXT CHECK (email IS NULL OR char_length(email) <= 150),
  phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  avatar_url TEXT,
  queue_score INT NOT NULL DEFAULT 80 CHECK (queue_score BETWEEN 0 AND 100),
  monthly_reward_points INT NOT NULL DEFAULT 0 CHECK (monthly_reward_points >= 0),
  max_monthly_reward INT NOT NULL DEFAULT 50 CHECK (max_monthly_reward >= 0),
  weekly_deduction INT NOT NULL DEFAULT 0 CHECK (weekly_deduction >= 0),
  is_eligible_for_reward BOOLEAN GENERATED ALWAYS AS (queue_score >= 90) STORED,
  current_queue_status TEXT NOT NULL DEFAULT 'Proper Queue' CHECK (char_length(current_queue_status) <= 50),
  join_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_username_unique
  ON public.students (lower(username)) WHERE username IS NOT NULL;

-- 4. BIOMETRIC FACE DESCRIPTORS (Heavy photos offloaded to MongoDB student_media)
CREATE TABLE IF NOT EXISTS public.face_data (
  student_id UUID PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  descriptor JSONB NOT NULL DEFAULT '[]'::jsonb,
  photo_path TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. CAMERAS (includes synced zone coordinates & penalty rules)
CREATE TABLE IF NOT EXISTS public.cameras (
  id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{2,30}$'),
  name TEXT NOT NULL CHECK (char_length(name) <= 150),
  location TEXT NOT NULL CHECK (char_length(location) <= 150),
  stream_type TEXT NOT NULL DEFAULT 'webcam' CHECK (stream_type IN ('webcam', 'ip_standby', 'ip', 'remote')),
  stream_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  fps INT NOT NULL DEFAULT 30 CHECK (fps BETWEEN 1 AND 120),
  confidence NUMERIC(5,2) NOT NULL DEFAULT 98.60 CHECK (confidence BETWEEN 0 AND 100),
  zone_x INT NOT NULL DEFAULT 15 CHECK (zone_x BETWEEN 0 AND 100),
  zone_y INT NOT NULL DEFAULT 40 CHECK (zone_y BETWEEN 0 AND 100),
  zone_width INT NOT NULL DEFAULT 70 CHECK (zone_width BETWEEN 1 AND 100),
  zone_height INT NOT NULL DEFAULT 55 CHECK (zone_height BETWEEN 1 AND 100),
  penalty_points INT NOT NULL DEFAULT 15 CHECK (penalty_points BETWEEN 1 AND 100),
  penalty_time INT NOT NULL DEFAULT 5 CHECK (penalty_time BETWEEN 1 AND 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.cameras (id, name, location, stream_type, is_active) VALUES
  ('CAM-01', 'Camera 01 (Lift 1 AI Vision Node)', 'Main Entrance Lift 1 Lobby', 'webcam', true),
  ('CAM-02', 'Camera 02 (Lift 2 Ground Floor)', 'Lift 2 Core Tower', 'ip_standby', true),
  ('CAM-03', 'Camera 03 (Main Food Court Canteen)', 'Food Court Counter Area', 'ip_standby', true),
  ('CAM-04', 'Camera 04 (Central Library Circulation)', 'Central Library Entry Gate', 'ip_standby', true)
ON CONFLICT (id) DO NOTHING;

-- 6. VIOLATIONS, AUDIT LOG, SETTINGS, PERKS, NOTIFICATIONS, REGISTRY, TOKENS, APPEALS, CYCLES
CREATE TABLE IF NOT EXISTS public.violations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  student_name TEXT NOT NULL,
  register_number TEXT,
  department_id TEXT REFERENCES public.departments(id) ON DELETE SET NULL,
  camera_id TEXT REFERENCES public.cameras(id) ON DELETE SET NULL,
  camera_name TEXT,
  penalty_points INT NOT NULL DEFAULT 15 CHECK (penalty_points BETWEEN 1 AND 100),
  reason TEXT NOT NULL DEFAULT 'Line Boundary Crossing / Queue Cut-In' CHECK (char_length(reason) <= 255),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor UUID,
  table_name TEXT NOT NULL,
  op TEXT NOT NULL,
  row_id TEXT,
  old_data JSONB,
  new_data JSONB
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_monthly_reward INT NOT NULL DEFAULT 50 CHECK (max_monthly_reward BETWEEN 0 AND 1000),
  weekly_deduction INT NOT NULL DEFAULT 15 CHECK (weekly_deduction BETWEEN 1 AND 100),
  min_score_for_reward INT NOT NULL DEFAULT 90 CHECK (min_score_for_reward BETWEEN 0 AND 100),
  violation_cooldown_sec INT NOT NULL DEFAULT 12 CHECK (violation_cooldown_sec BETWEEN 1 AND 300),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.perks (
  id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{2,30}$'),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 150),
  category TEXT NOT NULL CHECK (char_length(category) BETWEEN 2 AND 60),
  description TEXT NOT NULL CHECK (char_length(description) <= 500),
  points_cost INT NOT NULL CHECK (points_cost BETWEEN 1 AND 1000),
  icon TEXT NOT NULL DEFAULT 'Gift',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.perks (id, title, category, points_cost, description, icon, is_active) VALUES
  ('PRK-001', 'Canteen Express Pass', 'Dining', 15, 'Skip the main lunch line once a week using the QueueSense Priority Lane.', 'Utensils', true),
  ('PRK-002', 'Library Extended Borrowing', 'Academic', 20, 'Keep up to 5 books for an extra 14 days with zero late fee charges.', 'BookOpen', true),
  ('PRK-003', 'Campus Parking Spot Reservation', 'Campus Life', 30, 'Reserved front-row parking pass for 1 full week.', 'Car', true),
  ('PRK-004', 'Campus Coffee Voucher', 'Dining', 10, 'Free artisanal coffee or tea at the Central Campus Cafe.', 'Coffee', true)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.perk_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  perk_id TEXT NOT NULL REFERENCES public.perks(id) ON DELETE RESTRICT,
  points_spent INT NOT NULL CHECK (points_spent > 0),
  voucher_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'used', 'cancelled')),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('reward', 'alert', 'penalty', 'info')),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  message TEXT NOT NULL CHECK (char_length(message) <= 1000),
  is_read BOOLEAN NOT NULL DEFAULT false,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.storage_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL CHECK (char_length(entity_type) BETWEEN 2 AND 60),
  entity_id TEXT NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 120),
  primary_store TEXT NOT NULL CHECK (primary_store IN ('supabase', 'mongodb', 'both')),
  supabase_table TEXT,
  mongo_collection TEXT,
  mongo_doc_id TEXT,
  payload_bytes INT NOT NULL DEFAULT 0 CHECK (payload_bytes >= 0),
  checksum TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS public.display_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 2 AND 100),
  camera_id TEXT NOT NULL REFERENCES public.cameras(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.violation_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  violation_id UUID NOT NULL UNIQUE REFERENCES public.violations(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  review_note TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.reward_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_month TEXT NOT NULL UNIQUE CHECK (cycle_month ~ '^[0-9]{4}-[0-9]{2}$'),
  awarded_count INT NOT NULL DEFAULT 0 CHECK (awarded_count >= 0),
  points_per_student INT NOT NULL CHECK (points_per_student >= 0),
  min_score_threshold INT NOT NULL CHECK (min_score_threshold BETWEEN 0 AND 100),
  executed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. FUNCTIONS & TRIGGERS
CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = (SELECT auth.uid()) AND role = 'admin');
$$;

CREATE OR REPLACE FUNCTION private.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END
$$;

CREATE OR REPLACE FUNCTION private.audit_row()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.audit_log(actor, table_name, op, row_id, old_data, new_data)
  VALUES ((SELECT auth.uid()), tg_table_name, tg_op,
          (CASE WHEN tg_op = 'DELETE' THEN to_jsonb(old) ELSE to_jsonb(new) END) ->> 'id',
          CASE WHEN tg_op IN ('UPDATE','DELETE') THEN to_jsonb(old) END,
          CASE WHEN tg_op IN ('INSERT','UPDATE') THEN to_jsonb(new) END);
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION public.get_db_storage_metrics()
RETURNS JSONB LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.role()) <> 'service_role' AND NOT (SELECT private.is_admin()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'free_tier_limit_bytes', 524288000,
    'tables', COALESCE((
      SELECT jsonb_object_agg(relname, pg_total_relation_size(relid))
      FROM pg_stat_user_tables WHERE schemaname = 'public'
    ), '{}'::jsonb)
  );
END;
$$;

-- 8. STRICT RLS POLICIES ON ALL TABLES (Zero anon access)
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cameras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.violations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.perk_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.display_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.violation_appeals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_cycles ENABLE ROW LEVEL SECURITY;

CREATE POLICY dept_read ON public.departments FOR SELECT TO authenticated USING (true);
CREATE POLICY dept_admin_all ON public.departments FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY prof_read ON public.profiles FOR SELECT TO authenticated USING (id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY prof_admin_all ON public.profiles FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY stu_read ON public.students FOR SELECT TO authenticated USING (id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY stu_admin_all ON public.students FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));

CREATE POLICY face_admin ON public.face_data FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY cam_admin ON public.cameras FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY viol_read ON public.violations FOR SELECT TO authenticated USING (student_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY audit_read ON public.audit_log FOR SELECT TO authenticated USING ((SELECT private.is_admin()));
CREATE POLICY settings_read ON public.app_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY settings_admin_upd ON public.app_settings FOR UPDATE TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY perks_read ON public.perks FOR SELECT TO authenticated USING (is_active = true OR (SELECT private.is_admin()));
CREATE POLICY perks_admin_all ON public.perks FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY perk_redemptions_read ON public.perk_redemptions FOR SELECT TO authenticated USING (student_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY notif_read ON public.notifications FOR SELECT TO authenticated USING (student_id = (SELECT auth.uid()) OR student_id IS NULL OR (SELECT private.is_admin()));
CREATE POLICY notif_student_upd ON public.notifications FOR UPDATE TO authenticated USING (student_id = (SELECT auth.uid()) OR (SELECT private.is_admin())) WITH CHECK (student_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY notif_admin_ins ON public.notifications FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY notif_admin_del ON public.notifications FOR DELETE TO authenticated USING ((SELECT private.is_admin()));
CREATE POLICY storage_registry_admin ON public.storage_registry FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY display_tokens_admin ON public.display_tokens FOR ALL TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY appeals_read ON public.violation_appeals FOR SELECT TO authenticated USING (student_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));
CREATE POLICY appeals_student_ins ON public.violation_appeals FOR INSERT TO authenticated WITH CHECK (student_id = (SELECT auth.uid()));
CREATE POLICY appeals_admin_upd ON public.violation_appeals FOR UPDATE TO authenticated USING ((SELECT private.is_admin())) WITH CHECK ((SELECT private.is_admin()));
CREATE POLICY reward_cycles_read ON public.reward_cycles FOR SELECT TO authenticated USING (true);
CREATE POLICY reward_cycles_admin_ins ON public.reward_cycles FOR INSERT TO authenticated WITH CHECK ((SELECT private.is_admin()));
