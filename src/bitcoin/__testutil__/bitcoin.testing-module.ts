import { Provider, Type } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BitcoinService } from '../bitcoin.service';
import { BitcoinSdkService } from '../../bitcoinsdk/bitcoin.sdk.service';
import { BitcoinSdkConfig } from '../../bitcoinsdk/bitcoinSdkConfig';
import { CONFIG_OPTIONS } from '../../sdk/sdk.common';

/**
 * Testing module wiring the real `BitcoinService` and `BitcoinSdkService`
 * (no network: tests spy on the SDK methods).
 */
export const createBitcoinTestingModule = (
  options: { controllers?: Type<any>[]; providers?: Provider[] } = {},
): Promise<TestingModule> =>
  Test.createTestingModule({
    controllers: options.controllers ?? [],
    providers: [
      ...(options.providers ?? []),
      BitcoinService,
      BitcoinSdkService,
      {
        provide: CONFIG_OPTIONS,
        useValue: {
          rpcServerUrl: 'https://btc.example.com/',
          network: 'bitcoin',
          apiKey: 'fakebitcoinapikey',
        } as BitcoinSdkConfig,
      },
    ],
  }).compile();
