import { Controller, Sse } from '@nestjs/common';
import { EthersService } from './ethers.service';
import { map, Observable } from 'rxjs';
import { BlockNumber } from './dto/block-number';
import { FinalizedBlock } from './dto/finalized-block';
import { toMessageEvent } from '../common/message-utils';

@Controller('/ethers/sse')
class EthersSseController {
  constructor(private readonly ethersService: EthersService) {}

  /** Every new block number, in order. Event `id` is the block number. */
  @Sse('/block-number')
  newBlocks(): Observable<MessageEvent<BlockNumber>> {
    return this.ethersService
      .newBlocksStream()
      .pipe(map(toMessageEvent<BlockNumber>));
  }

  /** Every newly finalized block, in order. Event `id` is the block number. */
  @Sse('/finalized-blocks')
  finalizedBlocks(): Observable<MessageEvent<FinalizedBlock>> {
    return this.ethersService
      .finalizedBlocksStream()
      .pipe(map(toMessageEvent<FinalizedBlock>));
  }
}

export default EthersSseController;
