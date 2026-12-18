import { Logger, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { HttpService } from '@nestjs/axios';
import { EthersModule } from './ethers/ethers.module';
import { EthersController } from './ethers/ethers.controller';
import EthersSseController from './ethers/ethers.sse.controller';
import { EthersGateway } from './ethers/ethers.gateway';
import { EthersGraphqlResolver } from './ethers/ethers-graphql.resolver';
import { EthersSdkService } from './etherssdk/ethers.sdk.service';
import { SolkitModule } from './solkit/solkit.module';
import { SolkitController } from './solkit/solkit.controller';
import SolkitSseController from './solkit/solkit.sse.controller';
import { SolkitGateway } from './solkit/solkit.gateway';
import { SolkitGraphqlResolver } from './solkit/solkit-graphql.resolver';
import { SolkitSdkService } from './solkitsdk/solkit.sdk.service';
import { PeaqModule } from './peaq/peaq.module';
import { PeaqController } from './peaq/peaq.controller';
import { PeaqSdkService } from './peaqsdk/peaq.sdk.service';
import { WormholeModule } from './wormhole/wormhole.module';
import { WormholeController } from './wormhole/wormhole.controller';
import { WormholeSdkService } from './wormholesdk/wormhole.sdk.service';
import { ReapModule } from './reap/reap.module';
import { ReapController } from './reap/reap.controller';

/**
 * Each feature module must be self-contained: it registers its own SDK
 * module (with config from the environment), controllers and providers.
 */
describe('Feature modules', () => {
  const ENV = {
    ETHERS_RPC_SERVER_URL: 'https://eth.example.com/',
    ETHERS_RPC_API_KEY: 'v3/ethkey',
    ETHERS_RPC_FALLBACK_URLS: 'https://eth-fallback.example.com/key',
    ETHERS_MAX_POLL_MS: '6000',
    SOLKIT_RPC_SERVER_URL: 'https://sol.example.com',
    SOLKIT_WS_SERVER_URL: 'wss://sol.example.com',
    SOLKIT_RPC_FALLBACK_URLS: 'https://sol-fallback.example.com/?api-key=k',
    SOLKIT_MIN_POLL_MS: '2000',
    REAP_BASE_URL: 'https://reap.example.com/',
    REAP_API_KEY: 'reapkey',
  };
  const saved: Record<string, string | undefined> = {};

  const compile = (module: Type<unknown>): Promise<TestingModule> =>
    Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        module,
      ],
    }).compile();

  beforeAll(() => {
    for (const [key, value] of Object.entries(ENV)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
  });

  afterAll(() => {
    for (const key of Object.keys(ENV)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('EthersModule should wire the SDK from ETHERS_* settings', async () => {
    const module = await compile(EthersModule);
    for (const token of [
      EthersController,
      EthersSseController,
      EthersGateway,
      EthersGraphqlResolver,
    ]) {
      expect(module.get(token)).toBeInstanceOf(token);
    }

    const sdk = module.get(EthersSdkService);
    expect(sdk.activeRpcProvider).toBe('primary (https://eth.example.com)');
    expect(sdk.polling.maxPollMs).toBe(6_000);
  });

  it('SolkitModule should wire the SDK from SOLKIT_* settings', async () => {
    const module = await compile(SolkitModule);
    for (const token of [
      SolkitController,
      SolkitSseController,
      SolkitGateway,
      SolkitGraphqlResolver,
    ]) {
      expect(module.get(token)).toBeInstanceOf(token);
    }

    const sdk = module.get(SolkitSdkService);
    expect(sdk.activeRpcProvider).toBe('primary (https://sol.example.com)');
    expect(sdk.polling.minPollMs).toBe(2_000);
  });

  it('PeaqModule should wire the SDK', async () => {
    const module = await compile(PeaqModule);

    expect(module.get(PeaqController)).toBeInstanceOf(PeaqController);
    expect(module.get(PeaqSdkService)).toBeInstanceOf(PeaqSdkService);
  });

  it('WormholeModule should wire the SDK', async () => {
    const module = await compile(WormholeModule);

    expect(module.get(WormholeController)).toBeInstanceOf(WormholeController);
    expect(module.get(WormholeSdkService)).toBeInstanceOf(WormholeSdkService);
  });

  it('ReapModule should configure the HTTP client from REAP_* settings', async () => {
    const module = await compile(ReapModule);

    expect(module.get(ReapController)).toBeInstanceOf(ReapController);
    const { defaults } = module.get(HttpService).axiosRef;
    expect(defaults.baseURL).toBe('https://reap.example.com/');
    expect(defaults.headers['x-reap-api-key']).toBe('reapkey');
    expect(defaults.headers['Accept-Version']).toBe('v1.0');
  });
});
