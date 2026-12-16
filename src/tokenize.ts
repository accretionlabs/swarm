import { Tiktoken } from "js-tiktoken/lite";
import cl100k from "js-tiktoken/ranks/cl100k_base";

let encoder: Tiktoken | null = null;

function enc(): Tiktoken {
  if (!encoder) encoder = new Tiktoken(cl100k);
  return encoder;
}

/** cl100k_base, the GPT-4 family tokenizer. One real vocab, not a char estimate. */
export function countTokens(text: string): number {
  return enc().encode(text).length;
}

export const TOKENIZER = "cl100k_base";
