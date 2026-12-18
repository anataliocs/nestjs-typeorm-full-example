import { Injectable, Logger } from '@nestjs/common';
import { from, Observable } from 'rxjs';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import {
  BlockNotAvailableError,
  createBlockStream,
  IndexedBlock,
  shareLatest,
} from '../common/block-stream';
import { streamPolling } from '../sdk/block-polling';
import { BitcoinBlockNumber } from './dto/bitcoin-block-number';
import { BitcoinFinalizedBlock } from './dto/bitcoin-finalized-block';
import { BitcoinBlock } from './models/bitcoin-block';

@Injectable()
export class BitcoinService {
  private readonly logger = new Logger(BitcoinService.name);

  private readonly newBlocks$: Observable<IndexedBlock<BitcoinBlockNumber>>;
  private readonly finalizedBlocks$: Observable<
    IndexedBlock<BitcoinFinalizedBlock>
  >;

  constructor(private readonly bitcoinSdkService: BitcoinSdkService) {
    this.newBlocks$ = createBlockStream<BitcoinBlockNumber>({
      name: 'bitcoin:blocks',
      logger: this.logger,
      polling: streamPolling(bitcoinSdkService.polling, 'blocks'),
      fetchHead: () => bitcoinSdkService.getBlockNumber(),
      fetchBlock: (height) => Promise.resolve({ blockNumber: height }),
    }).pipe(shareLatest());

    this.finalizedBlocks$ = createBlockStream<BitcoinFinalizedBlock>({
      name: 'bitcoin:finalized',
      logger: this.logger,
      polling: streamPolling(bitcoinSdkService.polling, 'finalized'),
      fetchHead: () => bitcoinSdkService.getFinalizedBlockNumber(),
      fetchBlock: async (height) => {
        const header = await bitcoinSdkService.getBlockHeader(height);
        if (header === null) throw new BlockNotAvailableError(height);
        return {
          blockNumber: header.height,
          date: header.block.getUTCDate().toISOString(),
          hash: header.hash,
        };
      },
    }).pipe(shareLatest());
  }

  /** Chain tip height as a `BitcoinBlockNumber` DTO. */
  readonly _getBlockNumberJson: () => Promise<BitcoinBlockNumber> =
    async (): Promise<BitcoinBlockNumber> =>
      ({
        blockNumber: await this.bitcoinSdkService.getBlockNumber(),
      }) as BitcoinBlockNumber;

  /** Latest finalized block as a `BitcoinFinalizedBlock` DTO; `{}` if there is none yet. */
  readonly _getFinalizedBlocksJson: () => Promise<BitcoinFinalizedBlock> =
    async (): Promise<BitcoinFinalizedBlock> => {
      const blockOrNull = await this.bitcoinSdkService.getFinalizedBlock();
      if (blockOrNull === null) {
        return {} as BitcoinFinalizedBlock;
      }

      return {
        blockNumber: blockOrNull.height,
        date: blockOrNull.block.getUTCDate().toISOString(),
        hash: blockOrNull.hash,
      } as BitcoinFinalizedBlock;
    };

  /** Block by height as a `BitcoinBlock` GraphQL model; `null` above the chain tip. */
  readonly _getBlockByNumberGraphQL = async (
    blockNumber: number,
  ): Promise<BitcoinBlock | null> => {
    const blockOrNull = await this.bitcoinSdkService.getBlock(blockNumber);
    return blockOrNull === null
      ? null
      : ({
          creationDate: blockOrNull.block.getUTCDate().toISOString(),
          blockNumber: blockOrNull.height,
          hash: blockOrNull.hash,
          transactionCount: blockOrNull.block.transactions?.length ?? 0,
          nonce: blockOrNull.block.nonce,
        } as BitcoinBlock);
  };

  /** REST: RPC provider connection status. */
  serverStatusForApi(): string {
    const rpcServerStatus = this.bitcoinSdkService.rpcServerStatus;
    this.logger.log(`Bitcoin SDK Server Status: ${rpcServerStatus}`);

    return rpcServerStatus;
  }

  /** REST: chain tip height. */
  blockNumberForApi(): Observable<BitcoinBlockNumber> {
    return from(this._getBlockNumberJson());
  }

  /** REST: latest finalized block. */
  finalizedBlockForApi(): Observable<BitcoinFinalizedBlock> {
    return from(this._getFinalizedBlocksJson());
  }

  /** GraphQL: block details by number. */
  getBlockByNumberForGraphQL(
    blockNumber: number,
  ): Observable<BitcoinBlock | null> {
    return from(this._getBlockByNumberGraphQL(blockNumber));
  }

  /** SSE/WebSocket: every new chain tip height, in order (shared). */
  newBlocksStream(): Observable<IndexedBlock<BitcoinBlockNumber>> {
    return this.newBlocks$;
  }

  /** SSE/WebSocket: every newly finalized block (6 confirmations), in order (shared). */
  finalizedBlocksStream(): Observable<IndexedBlock<BitcoinFinalizedBlock>> {
    return this.finalizedBlocks$;
  }
}
