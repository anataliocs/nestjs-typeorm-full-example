import { firstValueFrom, of } from 'rxjs';
import { SolkitGraphqlResolver } from './solkit-graphql.resolver';
import { SolkitService } from './solkit.service';

describe('SolkitGraphqlResolver', () => {
  it('getSolanaBlockByNumber should delegate to the service', async () => {
    const block = { blockNumber: '361000000', hash: 'DNZV' };
    const service = { getBlockByNumberForGraphQL: jest.fn(() => of(block)) };
    const resolver = new SolkitGraphqlResolver(
      service as unknown as SolkitService,
    );

    await expect(
      firstValueFrom(resolver.getSolanaBlockByNumber('380000000')),
    ).resolves.toBe(block);
    expect(service.getBlockByNumberForGraphQL).toHaveBeenCalledWith(
      '380000000',
    );
  });
});
