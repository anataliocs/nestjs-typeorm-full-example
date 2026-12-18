import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EthersService } from './ethers.service';
import { EthersController } from './ethers.controller';
import { EthersGateway } from './ethers.gateway';
import EthersSseController from './ethers.sse.controller';
import { EthersGraphqlResolver } from './ethers-graphql.resolver';
import { EthersSdkModule } from '../etherssdk/ethersSdk.module';
import { EthersSdkConfig } from '../etherssdk/ethersSdkConfig';
import {
  readFallbackUrlsEnv,
  readRpcResilienceEnv,
} from '../sdk/rpc-resilience';
import { readNetworkPollingEnv } from '../sdk/block-polling';

@Module({
  imports: [
    EthersSdkModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) =>
        ({
          network: 'Mainnet',
          rpcServerUrl: configService.get<string>('ETHERS_RPC_SERVER_URL'),
          apiKey: configService.get<string>('ETHERS_RPC_API_KEY'),
          fallbackRpcServerUrls: readFallbackUrlsEnv(configService, 'ETHERS'),
          resilience: readRpcResilienceEnv(configService, 'ETHERS'),
          polling: readNetworkPollingEnv(configService, 'ETHERS'),
        }) as EthersSdkConfig,
      inject: [ConfigService],
    }),
  ],
  controllers: [EthersController, EthersSseController],
  providers: [EthersService, EthersGateway, EthersGraphqlResolver],
})
export class EthersModule {}
