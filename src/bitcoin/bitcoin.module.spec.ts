import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { networks } from 'bitcoinjs-lib';
import { BitcoinModule } from './bitcoin.module';
import { BitcoinController } from './bitcoin.controller';
import BitcoinSseController from './bitcoin.sse.controller';
import { BitcoinGateway } from './bitcoin.gateway';
import { BitcoinGraphqlResolver } from './bitcoin-graphql.resolver';
import { BitcoinService } from './bitcoin.service';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { jsonRpcResponse } from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

const ENV_KEYS = [
  'BITCOIN_RPC_SERVER_URL',
  'BITCOIN_RPC_API_KEY',
  'BITCOIN_NETWORK',
  'BITCOIN_RPC_FALLBACK_URLS',
  'BITCOIN_RPC_MAX_RETRIES',
  'BITCOIN_BLOCK_TIME_MS',
  'BITCOIN_MAX_POLL_MS',
] as const;

describe('BitcoinModule', () => {
  const savedEnv: Record<string, string | undefined> = {};

  const compile = (env: Partial<Record<(typeof ENV_KEYS)[number], string>>) => {
    for (const key of ENV_KEYS) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        BitcoinModule,
      ],
    }).compile();
  };

  beforeEach(() => {
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
    jest.restoreAllMocks();
  });

  it('should wire the SDK, service and every transport', async () => {
    const module: TestingModule = await compile({
      BITCOIN_RPC_SERVER_URL: 'http://127.0.0.1:18443/',
      BITCOIN_NETWORK: 'regtest',
    });

    expect(module.get(BitcoinSdkService).network).toBe(networks.regtest);
    for (const token of [
      BitcoinService,
      BitcoinController,
      BitcoinSseController,
      BitcoinGateway,
      BitcoinGraphqlResolver,
    ]) {
      expect(module.get(token)).toBeInstanceOf(token);
    }
  });

  it('should default to mainnet when BITCOIN_NETWORK is blank', async () => {
    const module = await compile({
      BITCOIN_RPC_SERVER_URL: 'http://127.0.0.1:8332/',
      BITCOIN_NETWORK: '',
    });

    expect(module.get(BitcoinSdkService).network).toBe(networks.bitcoin);
  });

  it('should call the RPC url + api key from the environment', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(jsonRpcResponse({ result: 840000, error: null }));
    const module = await compile({
      BITCOIN_RPC_SERVER_URL: 'https://btc.example.com/',
      BITCOIN_RPC_API_KEY: 'envapikey',
    });

    await expect(module.get(BitcoinSdkService).getBlockNumber()).resolves.toBe(
      840000,
    );
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://btc.example.com/envapikey',
    );
  });

  it('should apply fallback, resilience and polling settings from the environment', async () => {
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockImplementation((input) => {
        const url = input instanceof Request ? input.url : input.toString();
        return url.startsWith('https://primary.example')
          ? Promise.reject(new TypeError('fetch failed'))
          : Promise.resolve(jsonRpcResponse({ result: 840000, error: null }));
      });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const module = await compile({
      BITCOIN_RPC_SERVER_URL: 'https://primary.example/',
      BITCOIN_RPC_FALLBACK_URLS: 'https://fallback.example/key',
      BITCOIN_RPC_MAX_RETRIES: '1',
      BITCOIN_BLOCK_TIME_MS: '15000',
      BITCOIN_MAX_POLL_MS: '15000',
    });
    const sdk = module.get(BitcoinSdkService);

    await expect(sdk.getBlockNumber()).resolves.toBe(840000);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://primary.example/',
      'https://fallback.example/key',
    ]);
    expect(sdk.activeRpcProvider).toBe('fallback-1 (https://fallback.example)');
    expect(sdk.polling).toMatchObject({
      blockTimeMs: 15_000,
      maxPollMs: 15_000,
    });
  });

  it('should fail fast when BITCOIN_RPC_SERVER_URL is not set', async () => {
    await expect(compile({})).rejects.toThrow(
      'Bitcoin RPC URL is missing or invalid. Set BITCOIN_RPC_SERVER_URL.',
    );
  });
});
