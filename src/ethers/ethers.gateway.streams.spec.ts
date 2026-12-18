import { IncomingMessage } from 'node:http';
import { Logger } from '@nestjs/common';
import { MESSAGE_METADATA } from '@nestjs/websockets/constants';
import { firstValueFrom, of, toArray } from 'rxjs';
import { EthersGateway } from './ethers.gateway';
import { EthersService } from './ethers.service';
import { WebSocketSubscribeDto } from '../common/dto/websocket-subscribe.dto';

describe('EthersGateway streams', () => {
  const service = {
    newBlocksStream: jest.fn(),
    finalizedBlocksStream: jest.fn(),
  };
  const gateway = new EthersGateway(service as unknown as EthersService);
  const subscribe = (topic: string) =>
    gateway.onEvent(
      { client: 'jest', topic } as WebSocketSubscribeDto,
      {} as WebSocket,
    );

  beforeEach(() => {
    service.newBlocksStream.mockReset();
    service.finalizedBlocksStream.mockReset();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should subscribe to the ethers-subscribe-blocks message', () => {
    const handler = Object.getOwnPropertyDescriptor(
      EthersGateway.prototype,
      'onEvent',
    )?.value as object;
    expect(Reflect.getMetadata(MESSAGE_METADATA, handler)).toBe(
      'ethers-subscribe-blocks',
    );
  });

  it('block-number should stream WsResponses in order', async () => {
    service.newBlocksStream.mockReturnValue(
      of(
        { height: 24000000, block: { blockNumber: 24000000 } },
        { height: 24000001, block: { blockNumber: 24000001 } },
      ),
    );

    await expect(
      firstValueFrom(subscribe('block-number').pipe(toArray())),
    ).resolves.toEqual([
      { type: 'events', data: { blockNumber: 24000000 } },
      { type: 'events', data: { blockNumber: 24000001 } },
    ]);
  });

  it('finalized-blocks should stream WsResponses', async () => {
    const block = {
      blockNumber: 24000000,
      date: '2026-01-01T00:00:00.000Z',
      hash: 'h',
    };
    service.finalizedBlocksStream.mockReturnValue(
      of({ height: 24000000, block }),
    );

    await expect(
      firstValueFrom(subscribe('finalized-blocks')),
    ).resolves.toEqual({
      type: 'events',
      data: block,
    });
  });

  it('should reply with an error event for an unknown topic', async () => {
    await expect(firstValueFrom(subscribe('mempool'))).resolves.toEqual({
      event: 'error',
      data: { message: 'Invalid topic: mempool' },
    });
    expect(service.newBlocksStream).not.toHaveBeenCalled();
  });

  it('should log connections, disconnections and initialization', () => {
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    gateway.handleConnection({}, {
      rawHeaders: ['Host', '127.0.0.1:3000'],
    } as IncomingMessage);
    gateway.handleDisconnect({});
    gateway.afterInit(gateway.server);

    expect(log.mock.calls.map(([msg]) => String(msg))).toEqual([
      'Connected Websocket: Host 127.0.0.1:3000',
      'Received Websocket Disconnect',
      'WebSocket Gateway Initialized',
    ]);
  });
});
