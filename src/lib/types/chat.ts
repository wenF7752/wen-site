export type ContentCategory =
	| 'background'
	| 'skills'
	| 'workflow'
	| 'projects'
	| 'philosophy'
	| 'experience';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface ChatMessageMetadata {
	confidence: ConfidenceLevel;
	sources: ContentCategory[];
	suggestedFollowUps?: string[];
	truncated?: boolean;
	error?: { message: string };
}

// The body of POST /api/chat.
export interface ChatRequest {
	messages: { id: string; role: 'user' | 'assistant'; parts: { type: 'text'; text: string }[] }[];
	emailFormOpen?: boolean;
}

export const CHAT_QUESTION_MAX_CHARS = 500;

export const SECTION_MAP: Record<ContentCategory, string> = {
	workflow: '#ai-workflow',
	projects: '#projects',
	skills: '#ai-workflow',
	background: '',
	philosophy: '',
	experience: '#experience'
};

export const CATEGORY_LABELS: Record<ContentCategory, string> = {
	workflow: 'AI Workflow',
	projects: 'Projects',
	skills: 'Skills',
	background: 'Background',
	philosophy: 'Philosophy',
	experience: 'Experience'
};
