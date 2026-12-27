ALTER TABLE profiles ADD COLUMN language varchar(2) CHECK (language IN ('en', 'es'));
