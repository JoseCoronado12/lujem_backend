import { MigrationInterface, QueryRunner } from 'typeorm';

export class PasswordResetCodeControls1775000000000
  implements MigrationInterface
{
  name = 'PasswordResetCodeControls1775000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`clientes\`
        ADD \`reset_token_sent_at\` datetime NULL,
        ADD \`reset_token_attempts\` smallint unsigned NOT NULL DEFAULT 0,
        ADD \`reset_token_send_count\` tinyint unsigned NOT NULL DEFAULT 0,
        ADD \`reset_token_send_window_start\` datetime NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`clientes\`
        DROP COLUMN \`reset_token_send_window_start\`,
        DROP COLUMN \`reset_token_send_count\`,
        DROP COLUMN \`reset_token_attempts\`,
        DROP COLUMN \`reset_token_sent_at\`
    `);
  }
}
