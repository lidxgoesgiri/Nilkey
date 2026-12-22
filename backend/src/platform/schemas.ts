import { StrKey } from '@stellar/stellar-sdk';
import { type TSchema, type TSchemaOptions, Type } from 'typebox';

export const Address = Type.String({
  description: 'Address of a contract',
  examples: ['CANR35HAO5DL3HGAFNLDUQ5MTVHZCFTYKQKDZD7ZYJD56PDQZC47QMNG'],
});
export const Hash = Type.String({ description: 'SHA-256 in hex' });
export const CommitHash = Type.String({ description: 'Full hash of a Git commit' });
export const Time = Type.String({ format: 'date-time' });

/** Formats of the input. They include the checksum of an address. */
export const formats = {
  'stellar-account': (text: string) => StrKey.isValidEd25519PublicKey(text),
  'stellar-contract': (text: string) => StrKey.isValidContract(text),
  'stellar-address': (text: string) =>
    StrKey.isValidEd25519PublicKey(text) || StrKey.isValidContract(text),
};

export const Nullable = <T extends TSchema>(schema: T, options?: TSchemaOptions) =>
  Type.Union([schema, Type.Null()], options);
