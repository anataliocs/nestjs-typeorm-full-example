import { PATH_METADATA, SSE_METADATA } from '@nestjs/common/constants';
import { firstValueFrom, of, toArray } from 'rxjs';
import EthersSseController from './ethers.sse.controller';
import { EthersService } from './ethers.service';

describe('EthersSseController', () => {
  const service = {
    newBlocksStream: jest.fn(),
    finalizedBlocksStream: jest.fn(),
  };
  const controller = new EthersSseController(
    service as unknown as EthersService,
  );

  it.each([
    ['newBlocks', '/block-number'],
    ['finalizedBlocks', '/finalized-blocks'],
  ] as const)('%s should be an SSE route at /ethers/sse%s', (method, path) => {
    const handler = EthersSseController.prototype[method];
    expect(Reflect.getMetadata(PATH_METADATA, EthersSseController)).toBe(
      '/ethers/sse',
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(SSE_METADATA, handler)).toBe(true);
  });

  it('newBlocks should map indexed blocks to MessageEvents with the height as id', async () => {
    service.newBlocksStream.mockReturnValue(
      of(
        { height: 24000000, block: { blockNumber: 24000000 } },
        { height: 24000001, block: { blockNumber: 24000001 } },
      ),
    );

    await expect(
      firstValueFrom(controller.newBlocks().pipe(toArray())),
    ).resolves.toEqual([
      {
        type: 'message',
        id: 24000000,
        data: { blockNumber: 24000000 },
        retry: 0,
      },
      {
        type: 'message',
        id: 24000001,
        data: { blockNumber: 24000001 },
        retry: 0,
      },
    ]);
  });

  it('finalizedBlocks should map indexed blocks to MessageEvents', async () => {
    const block = {
      blockNumber: 24000000,
      date: '2026-01-01T00:00:00.000Z',
      hash: 'h',
    };
    service.finalizedBlocksStream.mockReturnValue(
      of({ height: 24000000, block }),
    );

    await expect(firstValueFrom(controller.finalizedBlocks())).resolves.toEqual(
      {
        type: 'message',
        id: 24000000,
        data: block,
        retry: 0,
      },
    );
  });
});
