-- Code by hand

ALTER TABLE applications DROP CONSTRAINT applications_type_check;
ALTER TABLE applications ADD CONSTRAINT applications_type_check
  CHECK (type IN ('travel', 'purchase', 'reimbursement', 'custom'));

-- 1. Process Template
CREATE TABLE process_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(80) NOT NULL UNIQUE,
  description VARCHAR(240),
  department_id UUID[] NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  current_version INTEGER DEFAULT 0,
  creator UUID REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. `JSONB`, Published Template
CREATE TABLE process_instances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES process_templates(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published')),
  process_fields JSONB,
  process_steps JSONB,
  applicant_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);

-- 3. Custom Approval
CREATE TABLE approval_custom (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id UUID NOT NULL UNIQUE REFERENCES applications(id) ON DELETE RESTRICT,
  title VARCHAR(240) NOT NULL,
  template_id UUID NOT NULL REFERENCES process_templates(id) ON DELETE RESTRICT,
  process_version_id UUID NOT NULL REFERENCES process_instances(id) ON DELETE RESTRICT,
  applicant_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'withdrawn')),

  applicant_field_values JSONB,
  current_seq_no UUID,
  resubmitted_from_id UUID REFERENCES applications(id) ON DELETE RESTRICT,
  rule_version VARCHAR(40) NOT NULL,
  submitted_version INTEGER NOT NULL CHECK (submitted_version > 1),
  route_snapshot JSONB NOT NULL CHECK (jsonb_typeof(route_snapshot) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- 4. Custom Log
CREATE TABLE custom_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  current_seq_no UUID,
  approver_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  action VARCHAR(20) NOT NULL DEFAULT 'submit'
    CHECK (action IN ('submit', 'approve', 'reject', 'withdraw')),

  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'invalidated', 'logged')),
  opinion VARCHAR(2000) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  handled_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- 5. Custom Attachment
CREATE TABLE custom_attachment (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id UUID NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
  field_key VARCHAR(50) NOT NULL,
  original_filename VARCHAR(180) NOT NULL,
  file_path VARCHAR(50) NOT NULL,
  mime_type VARCHAR(30) NOT NULL
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'application/pdf')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
