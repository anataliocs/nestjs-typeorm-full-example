import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule, TypeOrmModuleOptions } from '@nestjs/typeorm';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { join } from 'node:path';
import { User } from './user/entities/user.entity';
import { UserModule } from './user/user.module';
import { ReapModule } from './reap/reap.module';
import { PeaqModule } from './peaq/peaq.module';
import { WormholeModule } from './wormhole/wormhole.module';
import { EthersModule } from './ethers/ethers.module';
import { SolkitModule } from './solkit/solkit.module';
import { BitcoinModule } from './bitcoin/bitcoin.module';

/**
 * Root module: global config, database and GraphQL. Each feature module
 * registers its own SDK module, controllers, gateways and resolvers.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      envFilePath: ['.env.dev.local', '.env'],
      isGlobal: true,
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) =>
        ({
          type: 'postgres',
          host: configService.get<string>('POSTGRES_HOST'),
          port: configService.get<string>('POSTGRES_PORT'),
          username: configService.get<string>('POSTGRES_USER'),
          password: configService.get<string>('POSTGRES_PW'),
          database: configService.get<string>('POSTGRES_DB'),
          entities: [User],
          // synchronize: true should NOT be used in production
          synchronize: true,
          autoLoadEntities: true,
        }) as TypeOrmModuleOptions,
      inject: [ConfigService],
    }),
    GraphQLModule.forRoot<ApolloDriverConfig>({
      driver: ApolloDriver,
      // Code first: the schema and typings are generated on boot.
      autoSchemaFile: 'src/schema.gql',
      playground: true,
      definitions: {
        path: join(process.cwd(), 'src/graphql.ts'),
      },
    }),
    UserModule,
    ReapModule,
    PeaqModule,
    WormholeModule,
    EthersModule,
    SolkitModule,
    BitcoinModule,
  ],
})
export class AppModule {}
