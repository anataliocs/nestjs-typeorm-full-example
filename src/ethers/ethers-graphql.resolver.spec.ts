import { firstValueFrom, of } from 'rxjs';
import { EthersGraphqlResolver } from './ethers-graphql.resolver';
import { EthersService } from './ethers.service';

describe('EthersGraphqlResolver', () => {
  it('getBlockByNumber should delegate to the service', async () => {
    const block = { blockNumber: 24_000_000, hash: '0xab' };
    const service = { getBlockByNumberForGraphQL: jest.fn(() => of(block)) };
    const resolver = new EthersGraphqlResolver(
      service as unknown as EthersService,
    );

    await expect(
      firstValueFrom(resolver.getBlockByNumber(24_000_000)),
    ).resolves.toBe(block);
    expect(service.getBlockByNumberForGraphQL).toHaveBeenCalledWith(24_000_000);
  });
});
