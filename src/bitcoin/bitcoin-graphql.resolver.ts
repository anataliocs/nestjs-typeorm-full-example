import { Args, Int, Query, Resolver } from '@nestjs/graphql';
import { Observable } from 'rxjs';
import { BitcoinService } from './bitcoin.service';
import { BitcoinBlock } from './models/bitcoin-block';

// eslint-disable-next-line @typescript-eslint/no-unused-vars
@Resolver((of) => BitcoinBlock)
export class BitcoinGraphqlResolver {
  constructor(private readonly bitcoinService: BitcoinService) {}

  /** Block details by height; `null` if the chain has not reached it. */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  @Query((returns) => BitcoinBlock, { nullable: true })
  getBitcoinBlockByNumber(
    @Args('blockNumber', { type: () => Int }) blockNumber: number,
  ): Observable<BitcoinBlock | null> {
    return this.bitcoinService.getBlockByNumberForGraphQL(blockNumber);
  }
}
