import { INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { GraphQLModule, GraphQLSchemaHost } from '@nestjs/graphql';
import { graphql, GraphQLSchema, printType } from 'graphql';
import { firstValueFrom, from, of, throwError } from 'rxjs';
import { BitcoinGraphqlResolver } from './bitcoin-graphql.resolver';
import { BitcoinService } from './bitcoin.service';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { createBitcoinTestingModule } from './__testutil__/bitcoin.testing-module';
import {
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  GENESIS_NONCE,
  mockGenesisBlock,
} from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

describe('BitcoinGraphqlResolver', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('unit', () => {
    let resolver: BitcoinGraphqlResolver;
    let bitcoinSdkService: BitcoinSdkService;

    beforeEach(async () => {
      const module = await createBitcoinTestingModule({
        providers: [BitcoinGraphqlResolver],
      });
      resolver = module.get(BitcoinGraphqlResolver);
      bitcoinSdkService = module.get(BitcoinSdkService);
    });

    it('getBitcoinBlockByNumber should emit the block model', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getBlock')
        .mockResolvedValue(mockGenesisBlock(0));

      await expect(
        firstValueFrom(resolver.getBitcoinBlockByNumber(0)),
      ).resolves.toEqual({
        blockNumber: 0,
        creationDate: GENESIS_DATE_ISO,
        hash: GENESIS_HASH,
        nonce: GENESIS_NONCE,
        transactionCount: 1,
      });
      expect(sdkMock).toHaveBeenCalledWith(0);
    });

    it('getBitcoinBlockByNumber should emit null for a missing block', async () => {
      jest.spyOn(bitcoinSdkService, 'getBlock').mockResolvedValue(null);

      await expect(
        firstValueFrom(resolver.getBitcoinBlockByNumber(99999999)),
      ).resolves.toBeNull();
    });
  });

  describe('GraphQL schema', () => {
    let app: INestApplication;
    let schema: GraphQLSchema;
    const getBlockByNumberForGraphQL = jest.fn();

    beforeAll(async () => {
      const module = await Test.createTestingModule({
        imports: [
          GraphQLModule.forRoot<ApolloDriverConfig>({
            driver: ApolloDriver,
            autoSchemaFile: true,
          }),
        ],
        providers: [
          BitcoinGraphqlResolver,
          { provide: BitcoinService, useValue: { getBlockByNumberForGraphQL } },
        ],
      }).compile();
      app = module.createNestApplication({ logger: false });
      await app.init();
      schema = app.get(GraphQLSchemaHost).schema;
    });

    afterAll(async () => {
      await app.close();
    });

    beforeEach(() => {
      getBlockByNumberForGraphQL.mockReset();
    });

    const query = (source: string) =>
      graphql({ schema, source, contextValue: {} });

    it('should expose a nullable query with an Int argument', () => {
      const field = schema.getQueryType()?.getFields().getBitcoinBlockByNumber;

      expect(String(field?.type)).toBe('BitcoinBlock');
      expect(field?.args.map((a) => `${a.name}: ${String(a.type)}`)).toEqual([
        'blockNumber: Int!',
      ]);
    });

    it('should expose the BitcoinBlock type', () => {
      expect(printType(schema.getType('BitcoinBlock')!)).toContain(
        'nonce: Float!',
      );
      expect(printType(schema.getType('BitcoinBlock')!)).toContain(
        'transactionCount: Int!',
      );
    });

    it('should resolve a block, including a uint32 nonce above Int range', async () => {
      getBlockByNumberForGraphQL.mockReturnValue(
        from([
          {
            blockNumber: 840000,
            creationDate: '2024-04-20T00:09:27.000Z',
            hash: '0000000000000000000320283a032748cef8227873ff4872689bf23f1cda83a5',
            nonce: 3_932_395_645,
            transactionCount: 3050,
          },
        ]),
      );

      const result = await query(
        '{ getBitcoinBlockByNumber(blockNumber: 840000) { blockNumber creationDate hash nonce transactionCount } }',
      );

      expect(result.errors).toBeUndefined();
      expect(getBlockByNumberForGraphQL).toHaveBeenCalledWith(840000);
      expect(result.data).toEqual({
        getBitcoinBlockByNumber: {
          blockNumber: '840000',
          creationDate: '2024-04-20T00:09:27.000Z',
          hash: '0000000000000000000320283a032748cef8227873ff4872689bf23f1cda83a5',
          nonce: 3_932_395_645,
          transactionCount: 3050,
        },
      });
    });

    it('should resolve null for a block that does not exist yet', async () => {
      getBlockByNumberForGraphQL.mockReturnValue(of(null));

      const result = await query(
        '{ getBitcoinBlockByNumber(blockNumber: 99999999) { hash } }',
      );

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ getBitcoinBlockByNumber: null });
    });

    it('should surface SDK errors as GraphQL errors', async () => {
      getBlockByNumberForGraphQL.mockReturnValue(
        throwError(
          () =>
            new RangeError(
              'Bitcoin block height must be a non-negative integer, received: -1',
            ),
        ),
      );

      const result = await query(
        '{ getBitcoinBlockByNumber(blockNumber: -1) { hash } }',
      );

      expect(result.data).toEqual({ getBitcoinBlockByNumber: null });
      expect(result.errors?.[0].message).toBe(
        'Bitcoin block height must be a non-negative integer, received: -1',
      );
    });

    it.each(['1.5', '"840000"'])(
      'should reject a non-Int blockNumber %s before calling the service',
      async (arg) => {
        const result = await query(
          `{ getBitcoinBlockByNumber(blockNumber: ${arg}) { hash } }`,
        );

        expect(result.errors?.[0].message).toMatch(
          /Int cannot represent non-integer value/,
        );
        expect(getBlockByNumberForGraphQL).not.toHaveBeenCalled();
      },
    );
  });
});
