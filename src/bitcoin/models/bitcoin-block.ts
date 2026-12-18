import { Field, Float, ID, Int, ObjectType } from '@nestjs/graphql';

@ObjectType({ description: 'Bitcoin Block' })
export class BitcoinBlock {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  @Field((type) => ID, { description: 'Block height' })
  blockNumber!: number;

  @Field({ description: 'Block header time (ISO 8601, UTC)' })
  creationDate!: string;

  @Field({ description: 'Block hash (hex, RPC byte order)' })
  hash!: string;

  // Bitcoin nonce is a uint32, which overflows GraphQL `Int` (signed 32-bit).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  @Field((type) => Float, { description: 'Block header nonce (uint32)' })
  nonce!: number;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  @Field((type) => Int)
  transactionCount!: number;
}
