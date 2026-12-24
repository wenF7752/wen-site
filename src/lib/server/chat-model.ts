import { createOpenAI } from '@ai-sdk/openai'

const CHAT_MODEL_ID = 'kimi-k3.1-pro'

export function createChatModel(apiKey: string) {
	return createOpenAI({ apiKey, baseURL: 'https://api.moonshot.ai/v1' }).chat(CHAT_MODEL_ID)
}

// The model always reasons before it answers, and its effort defaults to the
// maximum. Reasoning tokens count toward maxOutputTokens, so every caller must
// leave room for them or the visible text comes back empty.
export const CHAT_PROVIDER_OPTIONS = { openai: { reasoningEffort: 'low' } } as const
