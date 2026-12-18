import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BitcoinService } from './bitcoin.service';
import { BitcoinController } from './bitcoin.controller';
import { BitcoinSdkModule } from '../bitcoinsdk/bitcoinSdk.module';
import BitcoinSseController from './bitcoin.sse.controller';
import {
  readFallbackUrlsEnv,
  readRpcResilienceEnv,
} from '../sdk/rpc-resilience';
import { readNetworkPollingEnv } from '../sdk/block-polling';
import { BitcoinGateway } from './bitcoin.gateway';
import { BitcoinGraphqlResolver } from './bitcoin-graphql.resolver';
import {
  BitcoinNetworkName,
  BitcoinSdkConfig,
} from '../bitcoinsdk/bitcoinSdkConfig';

@Module({
  imports: [
    BitcoinSdkModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) =>
        ({
          network:
            configService.get<BitcoinNetworkName>('BITCOIN_NETWORK') ||
            'bitcoin',
          rpcServerUrl: configService.get<string>('BITCOIN_RPC_SERVER_URL'),
          apiKey: configService.get<string>('BITCOIN_RPC_API_KEY'),
          fallbackRpcServerUrls: readFallbackUrlsEnv(configService, 'BITCOIN'),
          resilience: readRpcResilienceEnv(configService, 'BITCOIN'),
          polling: readNetworkPollingEnv(configService, 'BITCOIN'),
        }) as BitcoinSdkConfig,
      inject: [ConfigService],
    }),
  ],
  controllers: [BitcoinController, BitcoinSseController],
  providers: [BitcoinService, BitcoinGateway, BitcoinGraphqlResolver],
})
export class BitcoinModule {}
