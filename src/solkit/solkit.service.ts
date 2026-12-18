import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  SolanaBlockSummary,
  SolkitSdkService,
} from '../solkitsdk/solkit.sdk.service';
import { from, Observable } from 'rxjs';
import { SolanaBlockNumber } from './dto/solana-block-number';
import { SolanaBlock } from './model/solana-block';
import { UnixTimestamp } from '@solana/kit';
import { SolanaFinalizedBlock } from './dto/solana-finalized-block';
import {
  createBlockStream,
  IndexedBlock,
  shareLatest,
} from '../common/block-stream';
import { streamPolling } from '../sdk/block-polling';

@Injectable()
export class SolkitService {
  private readonly logger = new Logger(SolkitService.name);

  private readonly newBlocks$: Observable<IndexedBlock<SolanaBlockNumber>>;
  private readonly finalizedBlocks$: Observable<
    IndexedBlock<SolanaFinalizedBlock>
  >;

  constructor(private readonly solkitSdkService: SolkitSdkService) {
    // Block heights are contiguous: every height is emitted in order.
    this.newBlocks$ = createBlockStream<SolanaBlockNumber>({
      name: 'solkit:blocks',
      logger: this.logger,
      polling: streamPolling(solkitSdkService.polling, 'blocks'),
      fetchHead: async () => Number(await solkitSdkService.getBlockNumber()),
      fetchBlock: (height) => Promise.resolve({ blockNumber: String(height) }),
    }).pipe(shareLatest());

    // Indexed by slot: skipped slots (no block) are passed over.
    this.finalizedBlocks$ = createBlockStream<SolanaFinalizedBlock>({
      name: 'solkit:finalized',
      logger: this.logger,
      polling: streamPolling(solkitSdkService.polling, 'finalized'),
      fetchHead: async () => Number(await solkitSdkService.getFinalizedSlot()),
      fetchBlock: async (slot) => {
        const block = await solkitSdkService.getBlockSummary(BigInt(slot));
        return block === null ? null : this.toFinalizedBlock(block);
      },
    }).pipe(shareLatest());
  }

  /** Latest finalized block height as a `SolanaBlockNumber` DTO. */
  private readonly _getBlockNumberJson: () => Promise<SolanaBlockNumber> =
    async (): Promise<SolanaBlockNumber> =>
      ({
        blockNumber: (await this.solkitSdkService.getBlockNumber()).toString(),
      }) as SolanaBlockNumber;

  /** Latest finalized block as a `SolanaFinalizedBlock` DTO; 404 if there is none. */
  private readonly _getFinalizedBlocksJson: () => Promise<SolanaFinalizedBlock> =
    async (): Promise<SolanaFinalizedBlock> => {
      const finalizedBlock = await this.solkitSdkService.getFinalizedBlock();

      if (finalizedBlock === null) {
        throw new NotFoundException(`Latest finalized block not found.`);
      }

      return this.toFinalizedBlock(finalizedBlock);
    };

  private toFinalizedBlock(block: SolanaBlockSummary): SolanaFinalizedBlock {
    return {
      blockNumber: block.blockHeight?.toString() ?? '0',
      date: this.getCreationDateIso(block.blockTime),
      hash: block.blockhash,
    } as SolanaFinalizedBlock;
  }

  /** REST: RPC provider connection status. */
  serverStatusForApi(): string {
    const rpcServerStatus = this.solkitSdkService.rpcServerStatus;
    this.logger.log(`Solana Kit SDK Server Status: ${rpcServerStatus}`);

    return rpcServerStatus;
  }

  /** REST: latest finalized block height. */
  blockNumberForApi(): Observable<SolanaBlockNumber> {
    return from(this._getBlockNumberJson());
  }

  /** REST: latest finalized block. */
  finalizedBlockForApi(): Observable<SolanaFinalizedBlock> {
    return from(this._getFinalizedBlocksJson());
  }

  /** Block at a slot as a `SolanaBlock` GraphQL model; 404 if there is none. */
  readonly getBlockByNumberFromSdk = async (
    blockNumber: string,
  ): Promise<SolanaBlock> => {
    const solkitBlock =
      await this.solkitSdkService.getBlockByNumber(blockNumber);

    if (solkitBlock === null) {
      throw new NotFoundException(
        `Solana block not found for blockNumber=${blockNumber}`,
      );
    }

    return {
      blockNumber: solkitBlock.blockHeight?.toString() ?? '0',
      creationDate: this.getCreationDateIso(solkitBlock.blockTime),
      hash: String(solkitBlock.blockhash ?? ''),
      transactionCount: Array.isArray(solkitBlock.transactions)
        ? solkitBlock.transactions.length
        : 0,
    } as SolanaBlock;
  };

  private getCreationDateIso(solkitBlockTime: UnixTimestamp | null) {
    return solkitBlockTime != null
      ? new Date(Number(solkitBlockTime) * 1000).toISOString()
      : new Date(0).toISOString();
  }

  /** GraphQL: block details by number. */
  getBlockByNumberForGraphQL(blockNumber: string): Observable<SolanaBlock> {
    return from(this.getBlockByNumberFromSdk(blockNumber));
  }

  /** SSE/WebSocket: every new finalized block height, in order (shared). */
  newBlocksStream(): Observable<IndexedBlock<SolanaBlockNumber>> {
    return this.newBlocks$;
  }

  /** SSE/WebSocket: every newly finalized block, by slot, in order (shared). */
  finalizedBlocksStream(): Observable<IndexedBlock<SolanaFinalizedBlock>> {
    return this.finalizedBlocks$;
  }
}
