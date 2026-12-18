import { Controller, Sse } from '@nestjs/common';
import { SolkitService } from './solkit.service';
import { map, Observable } from 'rxjs';
import { SolanaBlockNumber } from './dto/solana-block-number';
import { SolanaFinalizedBlock } from './dto/solana-finalized-block';
import { toMessageEvent } from '../common/message-utils';

@Controller('/solkit/sse')
class SolkitSseController {
  constructor(private readonly solkitService: SolkitService) {}

  /** Every new finalized block height, in order. Event `id` is the height. */
  @Sse('/block-number')
  newBlocks(): Observable<MessageEvent<SolanaBlockNumber>> {
    return this.solkitService
      .newBlocksStream()
      .pipe(map(toMessageEvent<SolanaBlockNumber>));
  }

  /** Every newly finalized block, in order. Event `id` is the slot. */
  @Sse('/finalized-blocks')
  finalizedBlocks(): Observable<MessageEvent<SolanaFinalizedBlock>> {
    return this.solkitService
      .finalizedBlocksStream()
      .pipe(map(toMessageEvent<SolanaFinalizedBlock>));
  }
}

export default SolkitSseController;
