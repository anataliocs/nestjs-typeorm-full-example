import { Injectable, Logger } from '@nestjs/common';
import { EthersSdkService } from '../etherssdk/ethers.sdk.service';
import { from, Observable } from 'rxjs';
import { Block as EthersBlock } from 'ethers';
import { FinalizedBlock } from './dto/finalized-block';
import { BlockNumber } from './dto/block-number';
import { Block } from './models/block';
import {
  BlockNotAvailableError,
  createBlockStream,
  IndexedBlock,
  shareLatest,
} from '../common/block-stream';
import { streamPolling } from '../sdk/block-polling';

const toFinalizedBlock = (block: EthersBlock): FinalizedBlock =>
  ({
    blockNumber: block.number,
    date: block.date ?? '',
    hash: block.hash ?? '',
  }) as FinalizedBlock;

@Injectable()
export class EthersService {
  private readonly logger = new Logger(EthersService.name);

  private readonly newBlocks$: Observable<IndexedBlock<BlockNumber>>;
  private readonly finalizedBlocks$: Observable<IndexedBlock<FinalizedBlock>>;

  constructor(private readonly ethersSdkService: EthersSdkService) {
    this.newBlocks$ = createBlockStream<BlockNumber>({
      name: 'ethers:blocks',
      logger: this.logger,
      polling: streamPolling(ethersSdkService.polling, 'blocks'),
      fetchHead: () => ethersSdkService.getBlockNumber(),
      fetchBlock: (height) => Promise.resolve({ blockNumber: height }),
    }).pipe(shareLatest());

    // The head poll already fetches the finalized block; reuse it.
    let finalizedHead: EthersBlock | null = null;
    this.finalizedBlocks$ = createBlockStream<FinalizedBlock>({
      name: 'ethers:finalized',
      logger: this.logger,
      polling: streamPolling(ethersSdkService.polling, 'finalized'),
      fetchHead: async () => {
        finalizedHead = await ethersSdkService.getFinalizedBlock();
        return finalizedHead?.number ?? null;
      },
      fetchBlock: async (height) => {
        const block =
          finalizedHead?.number === height
            ? finalizedHead
            : await ethersSdkService.getBlock(height);
        if (block === null) throw new BlockNotAvailableError(height);
        return toFinalizedBlock(block);
      },
    }).pipe(shareLatest());
  }

  /** Latest block number as a `BlockNumber` DTO. */
  readonly _getBlockNumberJson: () => Promise<BlockNumber> =
    async (): Promise<BlockNumber> =>
      ({
        blockNumber: await this.ethersSdkService.getBlockNumber(),
      }) as BlockNumber;

  /** Latest finalized block as a `FinalizedBlock` DTO; `{}` if there is none. */
  readonly _getFinalizedBlocksJson: () => Promise<FinalizedBlock> =
    async (): Promise<FinalizedBlock> => {
      const blockOrNull = await this.ethersSdkService.getFinalizedBlock();
      if (blockOrNull === null) {
        return {} as FinalizedBlock;
      }

      return toFinalizedBlock(blockOrNull);
    };

  /** Block by number as a `Block` GraphQL model; `{}` if it does not exist. */
  readonly _getBlockByNumberGraphQL = async (blockNumber: number) => {
    const blockOrNull = await this.ethersSdkService.getBlock(blockNumber);
    return blockOrNull === null
      ? ({} as Block)
      : ({
          creationDate: blockOrNull.date ?? '',
          blockNumber: blockOrNull.number,
          hash: blockOrNull.hash ?? '',
          transactionCount: blockOrNull.length ?? 0,
          nonce: blockOrNull.nonce ?? '',
        } as Block);
  };

  /** REST: RPC provider connection status. */
  serverStatusForApi(): string {
    const rpcServerStatus = this.ethersSdkService.rpcServerStatus;
    this.logger.log(`Ethers SDK Server Status: ${rpcServerStatus}`);

    return rpcServerStatus;
  }

  /** REST: latest block number. */
  blockNumberForApi(): Observable<BlockNumber> {
    return from(this._getBlockNumberJson());
  }

  /** REST: latest finalized block. */
  finalizedBlockForApi(): Observable<FinalizedBlock> {
    return from(this._getFinalizedBlocksJson());
  }

  /** GraphQL: block details by number. */
  getBlockByNumberForGraphQL(blockNumber: number): Observable<Block> {
    return from(this._getBlockByNumberGraphQL(blockNumber));
  }

  /** SSE/WebSocket: every new block number, in order (shared). */
  newBlocksStream(): Observable<IndexedBlock<BlockNumber>> {
    return this.newBlocks$;
  }

  /** SSE/WebSocket: every newly finalized block, in order (shared). */
  finalizedBlocksStream(): Observable<IndexedBlock<FinalizedBlock>> {
    return this.finalizedBlocks$;
  }
}
