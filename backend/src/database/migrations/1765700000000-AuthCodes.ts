import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Email verification and password reset by one-time code, plus Google sign-in.
 * Existing users (including seeded demo accounts) are treated as verified.
 */
export class AuthCodes1765700000000 implements MigrationInterface {
  name = 'AuthCodes1765700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE users ADD COLUMN email_verified_at timestamptz`);
    await q.query(`UPDATE users SET email_verified_at = created_at`);
    await q.query(`ALTER TABLE users ADD COLUMN google_sub varchar(255)`);
    await q.query(`ALTER TABLE users ADD CONSTRAINT uq_users_google_sub UNIQUE (google_sub)`);
    await q.query(`CREATE TABLE auth_codes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id),
      purpose varchar(20) NOT NULL,
      code_hash varchar(64) NOT NULL,
      expires_at timestamptz NOT NULL,
      attempts integer NOT NULL DEFAULT 0,
      consumed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ck_auth_codes_purpose CHECK (purpose IN ('VERIFY_EMAIL','RESET_PASSWORD')),
      CONSTRAINT ck_auth_codes_attempts CHECK (attempts >= 0),
      CONSTRAINT ck_auth_codes_expiry CHECK (expires_at > created_at)
    )`);
    await q.query(`CREATE INDEX ix_auth_codes_user_purpose ON auth_codes (user_id, purpose, created_at DESC)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS auth_codes`);
    await q.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS uq_users_google_sub`);
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS google_sub`);
    await q.query(`ALTER TABLE users DROP COLUMN IF EXISTS email_verified_at`);
  }
}
