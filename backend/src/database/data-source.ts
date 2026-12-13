import 'reflect-metadata';
import { DataSource, DataSourceOptions } from 'typeorm';
import { ALL_ENTITIES } from './entities';
import { InitialSchema1765600000000 } from './migrations/1765600000000-InitialSchema';
import { AuthCodes1765700000000 } from './migrations/1765700000000-AuthCodes';

export function dataSourceOptions(url = process.env.DATABASE_URL ?? 'postgresql://resolvedesk:local_dev_only@localhost:5432/resolvedesk'): DataSourceOptions {
  return {
    type: 'postgres',
    url,
    entities: ALL_ENTITIES,
    migrations: [InitialSchema1765600000000, AuthCodes1765700000000],
    synchronize: false,
    migrationsRun: false,
    logging: process.env.DB_LOGGING === 'true' ? ['query', 'error'] : ['error'],
  };
}

export default new DataSource(dataSourceOptions());
