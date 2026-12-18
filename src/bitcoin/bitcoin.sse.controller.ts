import { Controller, Sse } from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { BitcoinService } from './bitcoin.service';
import { BitcoinBlockNumber } from './dto/bitcoin-block-number';
import { BitcoinFinalizedBlock } from './dto/bitcoin-finalized-block';
import { toMessageEvent } from '../common/message-utils';

@Controller('/bitcoin/sse')
class BitcoinSseController {
  constructor(private readonly bitcoinService: BitcoinService) {}

  /** Every new chain tip height, in order. Event `id` is the block height. */
  @Sse('/block-number')
  newBlocks(): Observable<MessageEvent<BitcoinBlockNumber>> {
    return this.bitcoinService
      .newBlocksStream()
      .pipe(map(toMessageEvent<BitcoinBlockNumber>));
  }

  /** Every newly finalized block (6 confirmations), in order. Event `id` is the height. */
  @Sse('/finalized-blocks')
  finalizedBlocks(): Observable<MessageEvent<BitcoinFinalizedBlock>> {
    return this.bitcoinService
      .finalizedBlocksStream()
      .pipe(map(toMessageEvent<BitcoinFinalizedBlock>));
  }
}

export default BitcoinSseController;
