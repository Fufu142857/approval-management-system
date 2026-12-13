-- Receipt metadata stays immutable. Only explicitly confirmed fields are authoritative.
CREATE TABLE ocr_results (
  attachment_id UUID PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
  attempt_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status TEXT NOT NULL CHECK (status IN ('recognized','failed','confirmed')),
  recognized_data JSONB NOT NULL CHECK (jsonb_typeof(recognized_data) = 'object'),
  confirmed_data JSONB CHECK (jsonb_typeof(confirmed_data) = 'object'),
  confirmed_at TIMESTAMPTZ,
  CHECK ((confirmed_data IS NULL) = (confirmed_at IS NULL)),
  CHECK (status <> 'confirmed' OR confirmed_at IS NOT NULL)
);
