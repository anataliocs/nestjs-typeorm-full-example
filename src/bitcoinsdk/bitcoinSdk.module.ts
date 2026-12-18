import { DynamicModule, FactoryProvider, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CONFIG_OPTIONS } from '../sdk/sdk.common';
import { BitcoinSdkConfig } from './bitcoinSdkConfig';
import { BitcoinSdkService } from './bitcoin.sdk.service';

interface BitcoinSdkModuleAsyncOptions {
  imports: ConfigModule[];
  useFactory: (...args: any[]) => Promise<BitcoinSdkConfig> | BitcoinSdkConfig;
  inject: FactoryProvider['inject'];
}

// https://docs.nestjs.com/fundamentals/dynamic-modules
@Module({ imports: [ConfigModule] })
export class BitcoinSdkModule {
  static registerAsync(options: BitcoinSdkModuleAsyncOptions): DynamicModule {
    return {
      module: BitcoinSdkModule,
      imports: [ConfigModule],
      providers: [
        {
          provide: CONFIG_OPTIONS,
          useFactory: options.useFactory,
          inject: [ConfigService],
        },
        BitcoinSdkService,
      ],
      exports: [BitcoinSdkService],
    };
  }
}
