import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SolkitService } from './solkit.service';
import { SolkitController } from './solkit.controller';
import { SolkitGraphqlResolver } from './solkit-graphql.resolver';
import SolkitSseController from './solkit.sse.controller';
import { SolkitGateway } from './solkit.gateway';
import { SolkitSdkModule } from '../solkitsdk/solkitSdk.module';
import { SolkitSdkConfig } from '../solkitsdk/solkitSdkConfig';
import {
  readFallbackUrlsEnv,
  readRpcResilienceEnv,
} from '../sdk/rpc-resilience';
import { readNetworkPollingEnv } from '../sdk/block-polling';

@Module({
  imports: [
    SolkitSdkModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) =>
        ({
          network: 'Mainnet',
          rpcServerUrl: configService.get<string>('SOLKIT_RPC_SERVER_URL'),
          wsServerUrl: configService.get<string>('SOLKIT_WS_SERVER_URL'),
          providerKeyPrefix: configService.get<string>(
            'SOLKIT_RPC_PROVIDER_KEY_PREFIX',
          ),
          fallbackRpcServerUrls: readFallbackUrlsEnv(configService, 'SOLKIT'),
          resilience: readRpcResilienceEnv(configService, 'SOLKIT'),
          polling: readNetworkPollingEnv(configService, 'SOLKIT'),
        }) as SolkitSdkConfig,
      inject: [ConfigService],
    }),
  ],
  controllers: [SolkitController, SolkitSseController],
  providers: [SolkitService, SolkitGraphqlResolver, SolkitGateway],
})
export class SolkitModule {}
