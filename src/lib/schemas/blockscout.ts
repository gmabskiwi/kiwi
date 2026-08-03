/**
 * Zod schemas for Blockscout v2 REST payloads.
 *
 * Deliberately lenient: fields Blockscout has added or renamed across versions
 * are optional and unknown keys are preserved, so a schema drift degrades to
 * "that one field is missing" rather than throwing away an entire page of
 * transactions. Anything the calculations depend on is still validated.
 */

import { z } from "zod";

const addressRef = z
  .object({
    hash: z.string(),
    name: z.string().nullish(),
    is_contract: z.boolean().nullish(),
    is_verified: z.boolean().nullish(),
  })
  .loose();

export const decodedInputSchema = z
  .object({
    method_call: z.string().nullish(),
    method_id: z.string().nullish(),
    parameters: z
      .array(
        z
          .object({
            name: z.string().nullish(),
            type: z.string().nullish(),
            value: z.unknown().nullish(),
          })
          .loose(),
      )
      .nullish(),
  })
  .loose();

export const bsTransactionSchema = z
  .object({
    hash: z.string(),
    timestamp: z.string().nullish(),
    block_number: z.number().nullish(),
    from: addressRef.nullish(),
    to: addressRef.nullish(),
    created_contract: addressRef.nullish(),
    value: z.string().nullish(),
    gas_used: z.union([z.string(), z.number()]).nullish(),
    gas_price: z.union([z.string(), z.number()]).nullish(),
    fee: z
      .object({ type: z.string().nullish(), value: z.string().nullish() })
      .loose()
      .nullish(),
    method: z.string().nullish(),
    status: z.string().nullish(),
    result: z.string().nullish(),
    decoded_input: decodedInputSchema.nullish(),
    transaction_types: z.array(z.string()).nullish(),
    tx_types: z.array(z.string()).nullish(),
  })
  .loose();
export type BsTransaction = z.infer<typeof bsTransactionSchema>;

const tokenRef = z
  .object({
    address: z.string().nullish(),
    address_hash: z.string().nullish(),
    symbol: z.string().nullish(),
    name: z.string().nullish(),
    decimals: z.union([z.string(), z.number()]).nullish(),
    type: z.string().nullish(),
  })
  .loose();

export const bsTokenTransferSchema = z
  .object({
    transaction_hash: z.string().nullish(),
    tx_hash: z.string().nullish(),
    timestamp: z.string().nullish(),
    block_number: z.number().nullish(),
    from: addressRef.nullish(),
    to: addressRef.nullish(),
    token: tokenRef.nullish(),
    method: z.string().nullish(),
    log_index: z.union([z.string(), z.number()]).nullish(),
    total: z
      .object({
        value: z.string().nullish(),
        decimals: z.union([z.string(), z.number()]).nullish(),
        token_id: z.string().nullish(),
        token_instance: z.unknown().nullish(),
      })
      .loose()
      .nullish(),
  })
  .loose();
export type BsTokenTransfer = z.infer<typeof bsTokenTransferSchema>;

export const bsInternalTxSchema = z
  .object({
    transaction_hash: z.string().nullish(),
    tx_hash: z.string().nullish(),
    timestamp: z.string().nullish(),
    block_number: z.number().nullish(),
    from: addressRef.nullish(),
    to: addressRef.nullish(),
    value: z.string().nullish(),
    type: z.string().nullish(),
    success: z.boolean().nullish(),
  })
  .loose();
export type BsInternalTx = z.infer<typeof bsInternalTxSchema>;

export const bsLogSchema = z
  .object({
    transaction_hash: z.string().nullish(),
    tx_hash: z.string().nullish(),
    address: addressRef.nullish(),
    topics: z.array(z.string().nullable()).nullish(),
    data: z.string().nullish(),
    index: z.union([z.string(), z.number()]).nullish(),
    decoded: decodedInputSchema.nullish(),
    block_number: z.number().nullish(),
  })
  .loose();
export type BsLog = z.infer<typeof bsLogSchema>;

export const bsSmartContractSchema = z
  .object({
    name: z.string().nullish(),
    is_verified: z.boolean().nullish(),
    abi: z.array(z.unknown()).nullish(),
    language: z.string().nullish(),
    compiler_version: z.string().nullish(),
    verified_at: z.string().nullish(),
    proxy_type: z.string().nullish(),
    implementations: z.array(z.unknown()).nullish(),
  })
  .loose();
export type BsSmartContract = z.infer<typeof bsSmartContractSchema>;

export const bsTokenInfoSchema = z
  .object({
    address: z.string().nullish(),
    address_hash: z.string().nullish(),
    name: z.string().nullish(),
    symbol: z.string().nullish(),
    decimals: z.union([z.string(), z.number()]).nullish(),
    type: z.string().nullish(),
    total_supply: z.string().nullish(),
    holders: z.union([z.string(), z.number()]).nullish(),
    holders_count: z.union([z.string(), z.number()]).nullish(),
    exchange_rate: z.string().nullish(),
  })
  .loose();
export type BsTokenInfo = z.infer<typeof bsTokenInfoSchema>;

export const bsAddressSchema = z
  .object({
    hash: z.string(),
    coin_balance: z.string().nullish(),
    is_contract: z.boolean().nullish(),
    is_verified: z.boolean().nullish(),
    name: z.string().nullish(),
    creator_address_hash: z.string().nullish(),
    creation_transaction_hash: z.string().nullish(),
    creation_tx_hash: z.string().nullish(),
    token: tokenRef.nullish(),
  })
  .loose();
export type BsAddress = z.infer<typeof bsAddressSchema>;

export const bsTokenBalanceSchema = z
  .object({
    token: tokenRef.nullish(),
    value: z.string().nullish(),
    token_id: z.string().nullish(),
  })
  .loose();

export const bsNftItemSchema = z
  .object({
    id: z.string().nullish(),
    token: tokenRef.nullish(),
    token_type: z.string().nullish(),
    value: z.string().nullish(),
  })
  .loose();

/** Generic paginated envelope: { items: [...], next_page_params: {...}|null }. */
export function paginated<T>(item: z.ZodType<T>) {
  return z
    .object({
      items: z.array(item).nullish(),
      next_page_params: z.record(z.string(), z.unknown()).nullish(),
    })
    .loose();
}

export const bsTokenBalancesSchema = z.array(bsTokenBalanceSchema);
