import { Logger } from '@nestjs/common';
import { WsResponse } from '@nestjs/websockets';
import { MESSAGE_METADATA } from '@nestjs/websockets/constants';
import { IncomingMessage } from 'node:http';
import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { BITCOIN_SUBSCRIBE_EVENT, BitcoinGateway } from './bitcoin.gateway';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { WebSocketSubscribeDto } from '../common/dto/websocket-subscribe.dto';
import { createBitcoinTestingModule } from './__testutil__/bitcoin.testing-module';
import {
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  mockGenesisHeader,
} from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

describe('BitcoinGateway', () => {
  let gateway: BitcoinGateway;
  let bitcoinSdkService: BitcoinSdkService;
  let logSpy: jest.SpiedFunction<Logger['log']>;
  let subscription: Subscription | undefined;

  const client = {} as WebSocket;
  const subscribe = (topic: string) =>
    gateway.onEvent({ client: 'jest', topic } as WebSocketSubscribeDto, client);

  beforeEach(async () => {
    jest.useFakeTimers();
    logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    const module = await createBitcoinTestingModule({
      providers: [BitcoinGateway],
    });
    gateway = module.get(BitcoinGateway);
    bitcoinSdkService = module.get(BitcoinSdkService);
  });

  afterEach(() => {
    subscription?.unsubscribe();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const collect = <T>(source: Observable<T>): T[] => {
    const values: T[] = [];
    subscription = source.subscribe((v) => values.push(v));
    return values;
  };

  it('should subscribe to the bitcoin-subscribe-blocks message', () => {
    expect(BITCOIN_SUBSCRIBE_EVENT).toBe('bitcoin-subscribe-blocks');
    const handler = Object.getOwnPropertyDescriptor(
      BitcoinGateway.prototype,
      'onEvent',
    )?.value as object;
    expect(Reflect.getMetadata(MESSAGE_METADATA, handler)).toBe(
      'bitcoin-subscribe-blocks',
    );
  });

  it('block-number topic should stream every new chain tip height in order', async () => {
    jest
      .spyOn(bitcoinSdkService, 'getBlockNumber')
      .mockResolvedValueOnce(200)
      .mockResolvedValueOnce(200)
      .mockResolvedValue(202);

    const messages = collect(subscribe('block-number'));
    await jest.advanceTimersByTimeAsync(60_000);

    expect(messages).toEqual([
      { type: 'events', data: { blockNumber: 200 } },
      { type: 'events', data: { blockNumber: 201 } },
      { type: 'events', data: { blockNumber: 202 } },
    ]);
    expect(logSpy).toHaveBeenCalledWith(
      'Event: bitcoin-subscribe-blocks Client: jest Topic: block-number',
    );
  });

  it('finalized-blocks topic should stream finalized block details', async () => {
    jest
      .spyOn(bitcoinSdkService, 'getFinalizedBlockNumber')
      .mockResolvedValueOnce(194)
      .mockResolvedValue(195);
    jest
      .spyOn(bitcoinSdkService, 'getBlockHeader')
      .mockImplementation((height) =>
        Promise.resolve(mockGenesisHeader(height)),
      );

    const messages = collect(subscribe('finalized-blocks'));
    await jest.advanceTimersByTimeAsync(30_000);

    expect(messages).toEqual([
      {
        type: 'events',
        data: { blockNumber: 194, date: GENESIS_DATE_ISO, hash: GENESIS_HASH },
      },
      {
        type: 'events',
        data: { blockNumber: 195, date: GENESIS_DATE_ISO, hash: GENESIS_HASH },
      },
    ]);
  });

  it('should reply with an error event for an unknown topic', async () => {
    const sdkMock = jest.spyOn(bitcoinSdkService, 'getBlockNumber');

    const response = (await firstValueFrom(
      subscribe('mempool'),
    )) as unknown as { event: string } & WsResponse<unknown>;

    expect(response).toEqual({
      event: 'error',
      data: { message: 'Invalid topic: mempool' },
    });
    expect(sdkMock).not.toHaveBeenCalled();
  });

  it('handleConnection should log the request headers', () => {
    gateway.handleConnection({}, {
      rawHeaders: ['Host', '127.0.0.1:3000'],
    } as IncomingMessage);

    expect(logSpy).toHaveBeenCalledWith(
      'Connected Websocket: Host 127.0.0.1:3000',
    );
  });

  it('handleConnection should tolerate a missing request', () => {
    expect(() => gateway.handleConnection({})).not.toThrow();
  });

  it('afterInit and handleDisconnect should log', () => {
    gateway.afterInit(gateway.server);
    gateway.handleDisconnect({});

    expect(logSpy).toHaveBeenCalledWith('WebSocket Gateway Initialized');
    expect(logSpy).toHaveBeenCalledWith('Received Websocket Disconnect');
  });
});
