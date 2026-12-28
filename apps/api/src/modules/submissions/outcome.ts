import type { SendChannel } from '../../database/types.js';

export interface AuthorityFinding {
  code: string;
  level: 'error' | 'warning';
  field: string;
  message: string;
}

/** A final answer. "Rejected" means the other side read the file and refused it. */
export interface FinalAnswer {
  result: 'accepted' | 'accepted_with_warnings' | 'rejected';
  httpStatus?: number;
  reply?: string;
  findings: AuthorityFinding[];
}
/** Nobody knows whether the file arrived, so the same file goes again later. */
export interface NoReply {
  result: 'no_reply';
  httpStatus?: number;
  reply?: string;
  /** Set when ZATCA says that clearance is switched off and the file must be reported instead. */
  useChannel?: SendChannel;
}
/** The provider took the file and will call back with the answer. */
export interface Waiting {
  result: 'waiting';
}
export type Outcome = FinalAnswer | NoReply | Waiting;

export interface OutgoingDocument {
  uuid: string;
  hash: string | null;
  xml: Buffer;
  channel: SendChannel;
}
