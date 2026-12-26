/**
 * Portfolio knowledge base for RAG chatbot.
 * Each entry becomes one or more chunks in the vector store.
 * Update this file when your experience or projects change, then re-run the ingest script.
 *
 * `title` names the evidence node on the match page, and chunks about the same thing share it.
 * `evidence` limits the verdict a chunk can support, and only `work` allows `holds`.
 */

import type { ContentCategory } from '../types/chat.js';

export type EvidenceTier = 'work' | 'small' | 'listed';

export interface ContentChunk {
	text: string;
	metadata: {
		source: string;
		category: ContentCategory;
		title: string;
		evidence: EvidenceTier;
	};
}

export const portfolioContent: ContentChunk[] = [
	// --- Background ---
	{
		text: `Wen is a full-stack developer who now concentrates on applications built on large language models (LLMs). With more than three years of professional experience, he has taken a retrieval-augmented assistant from data pipeline to product interface, including retrieval, evaluation, and safety controls, under enterprise sign-in and data restrictions. He works with AI-native development workflows, where human judgment drives every decision.`,
		metadata: {
			source: 'background',
			category: 'background',
			title: 'Background',
			evidence: 'listed'
		}
	},
	{
		text: `Wen's technical stack includes SvelteKit, TypeScript, Node.js, Tailwind CSS, and PostgreSQL for full-stack development. He uses Svelte 5 with the runes API exclusively and follows strict type-safety practices with TypeScript in strict mode.`,
		metadata: {
			source: 'background',
			category: 'skills',
			title: 'Tech stack',
			evidence: 'listed'
		}
	},

	// --- AI Workflow ---
	{
		text: `Wen's AI workflow follows a four-phase pipeline: Architect, Build, Validate, and Ship. In the Architect phase, he uses AI as a thinking partner for system design, tradeoff analysis, and architecture planning. Context engineering and structured prompts ensure the AI produces grounded, useful output.`,
		metadata: {
			source: 'workflow',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},
	{
		text: `In the Build phase, Wen uses agent orchestration to decompose features into parallel AI-ready tasks. Multiple coding agents work simultaneously while he reviews and synthesizes their output. Human oversight is maintained at every merge point.`,
		metadata: {
			source: 'workflow',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},
	{
		text: `The Validate phase combines AI-powered code review with automated quality gates. Harness engineering provides pre and post-action hooks that catch lint errors, type issues, and regressions automatically. AI reviews complex pull requests, but final judgment is always human.`,
		metadata: {
			source: 'workflow',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},
	{
		text: `In the Ship phase, CI/CD pipelines with AI-driven quality gates ensure production confidence. Automated build verification, static analysis, and deployment pipelines catch issues before they reach production. AI-assisted monitoring helps detect anomalies early.`,
		metadata: {
			source: 'workflow',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},

	// --- AI Skills ---
	{
		text: `Wen's core AI engineering skills include: Agent Orchestration (coordinating multi-agent systems, task decomposition, parallel delegation), Context Engineering (system prompt architecture, RAG pipeline design, MCP integration), and AI-Assisted Architecture (AI-driven system design, codebase-wide refactors, automated scaffolding).`,
		metadata: {
			source: 'skills',
			category: 'skills',
			title: 'AI engineering skills',
			evidence: 'listed'
		}
	},
	{
		text: `Wen is skilled in Harness Engineering (building runtime layers around AI agents with hooks, evaluation mechanisms, safety controls, and CI/CD integration), Prompt Engineering (chain-of-thought and few-shot prompt design, evaluation, regression testing, domain-specific prompt libraries), and Agentic Workflow Design (research-plan-execute development cycles, delegate-review-own operating models).`,
		metadata: {
			source: 'skills',
			category: 'skills',
			title: 'AI engineering skills',
			evidence: 'listed'
		}
	},
	{
		text: `Wen practices critical evaluation of AI-generated output. He believes in using AI to amplify engineering judgment, not replace it. Every AI suggestion is validated against requirements, tested for edge cases, and reviewed for security implications before acceptance.`,
		metadata: {
			source: 'philosophy',
			category: 'philosophy',
			title: 'Philosophy',
			evidence: 'listed'
		}
	},

	{
		text: `Wen's LLM engineering skills cover retrieval-augmented generation (RAG), hybrid retrieval that fuses BM25 and vector search rankings, citation grounding, evaluation of model output, structured outputs, safety guardrails, and the Model Context Protocol (MCP) for agent tooling.`,
		metadata: {
			source: 'skills-llm',
			category: 'skills',
			title: 'AI engineering skills',
			evidence: 'listed'
		}
	},

	// --- Projects ---
	{
		text: `Wen's AI-Native Portfolio site is a meta-demonstration of his AI workflow. The entire site was built using AI-assisted development: architecture planned by coding agents, implemented with AI-augmented editors, and validated through automated hooks. It uses SvelteKit 2, Svelte 5 (runes API exclusively), TypeScript in strict mode, and Tailwind CSS v4. Deployed to Vercel with Node.js 22.`,
		metadata: {
			source: 'projects',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `The portfolio features a RAG-powered chatbot that demonstrates Retrieval-Augmented Generation in production. It embeds a typed question with OpenAI text-embedding-3-small, searches recorded passage vectors in server memory, and writes the answer with OpenAI gpt-6-luna. Visitors can ask questions about Wen's experience and get grounded, accurate answers.`,
		metadata: {
			source: 'projects',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},

	{
		text: `Omabite (omabite.food) is a personal project by Wen that picks one dish for UberEats users. A wizard with five short steps leads to a specific dish at a specific restaurant, with a reason for the choice and a deep link to order. One server-sent events pipeline runs Brave search, Apify menu scraping, and Kimi ranking, then checks the pick against the menu and the user's allergens. It uses Next.js 16, React 19, TypeScript, and Zod 4, and its source is at github.com/wenF7752/Omakai.`,
		metadata: {
			source: 'projects-omabite',
			category: 'projects',
			title: 'Omabite',
			evidence: 'small'
		}
	},
	{
		text: `This website also has a job description match agent. A visitor pastes a job description, and the agent looks in this knowledge base for evidence behind each requirement. The model chooses the search queries and whether to search again, while code limits the number of steps and checks every quote. Each requirement ends as holds, thin, or breaks, with no overall score. The job description is not stored, a daily spending cap applies, and an email goes out only after the visitor approves the draft.`,
		metadata: {
			source: 'projects-match-agent',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `This website also has an evaluation gate that decides whether a cheaper model may replace the one behind the job description match agent. It asks 33 fixed questions, five times each, and the pass rules were committed before the candidate model ran. A recorder in TypeScript saves every answer, and a Python script, tested with unittest, scores the answers and applies the rules. In the recorded run the gate blocked the candidate, which gave six more wrong answers than the live model when the rules allowed three.`,
		metadata: {
			source: 'projects-eval-gate',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},

	// --- Technical Architecture: RAG Pipeline ---
	{
		text: `The RAG pipeline follows a precise flow: a user message arrives via POST /api/chat, the server enforces rate limiting (10 requests per minute per IP) and checks the message length (500 chars max). The question is embedded with OpenAI text-embedding-3-small, except for the questions that the site itself suggests, whose vectors are recorded ahead of time. The server compares that vector with the recorded vector of every passage in memory and keeps the five closest, with no database request. The model receives those passages and at most the last 10 messages of the conversation.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `Query routing sends every incoming question down one of three paths before anything answers it. Path A handles greetings (detected via regex pattern matching for hi, hello, hey, etc.) and returns a canned welcome message with suggested follow-up questions, with no LLM call or embedding needed. Path B handles low-confidence queries while the contact form is closed. These are queries where the top retrieval similarity score is below 0.25, and they get a polite decline with suggested follow-up questions, again with no LLM call. Path C handles medium and high confidence queries (similarity >= 0.25), and every question asked while the contact form is open, by streaming an LLM response grounded in the retrieved passages. The model has one tool, which opens a contact form. It drafts the email from that form, and code sends it only after the visitor approves it.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `Confidence scoring is computed from the top cosine similarity between the question and the passages. A score of 0.45 or higher maps to high confidence, 0.25 to 0.45 maps to medium confidence, and below 0.25 maps to low confidence. This three-tier system prevents the LLM from hallucinating on off-topic questions (low confidence gets declined unless the contact form is open) while still providing helpful answers when context is available. Each response carries metadata including the confidence level, source categories, and optional suggested follow-up questions.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `The chat API writes the AI SDK's UI message stream itself and returns it with createUIMessageStreamResponse. Greetings and declined questions get fixed text, and model answers are streamed as they arrive from streamText over the OpenAI Responses API. Each stream starts with a chunk that carries the metadata and ends with a finish chunk that also reports a cut or failed answer. The model runs with reasoning effort none, an output limit of 800 tokens, a time limit of 30 seconds, and response storage turned off.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},

	// --- Technical Architecture: Database ---
	{
		text: `The database layer uses Supabase with the pgvector extension. A single documents table stores id (bigserial), content (text), metadata (jsonb with category, source, title, and evidence tier), embedding (vector with 1536 dimensions matching OpenAI text-embedding-3-small output), and created_at (timestamptz). An IVFFlat index with 100 lists on the embedding column using cosine_ops enables fast approximate nearest neighbor search. The job match agent uses a hybrid_search_documents function that joins full-text keyword ranking with vector ranking by reciprocal rank fusion, and a match_usage table that keeps each day's spend and run count. The star map ranks a visitor's question against the same table. The chat reads no database, because it searches recorded vectors in server memory.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},
	{
		text: `The content ingestion pipeline is a standalone CLI script (scripts/ingest.ts) that runs outside SvelteKit using dotenv for environment variables. It reads curated content chunks from portfolio-content.ts, clears existing documents from Supabase, batch-embeds all chunk texts via the OpenAI embeddings API, then bulk-inserts rows with content, metadata, and embeddings. Content chunks are manually curated rather than auto-chunked, with each chunk focused on a single topic for optimal retrieval precision.`,
		metadata: {
			source: 'architecture',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},

	// --- Engineering Approach ---
	{
		text: `Wen's engineering approach for this project follows a strict research-plan-execute workflow. Every non-trivial feature starts with a research phase where findings are written to research/ markdown files. Then a detailed plan is written in plans/ with restated problem, assumptions, constraints, files affected, data flow model, and verification strategy. Only after the plan is reviewed and approved does implementation begin, executed mechanically with each task checked off as completed.`,
		metadata: {
			source: 'engineering',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},
	{
		text: `The project uses harness engineering to maintain code quality during AI-assisted development. A PostToolUse hook runs ESLint automatically on every file edit (TypeScript, JavaScript, and Svelte files), catching lint errors immediately. The CLAUDE.md file encodes project conventions, hard rules, and learned rules that accumulate over sessions. When a mistake happens, the root cause is identified, a fix is encoded as a rule in CLAUDE.md, and the change is logged to a harness changelog. This creates a feedback loop that prevents the same mistakes from recurring.`,
		metadata: {
			source: 'engineering',
			category: 'workflow',
			title: 'AI workflow',
			evidence: 'listed'
		}
	},
	{
		text: `Context engineering is central to how Wen builds with AI. The CLAUDE.md file serves as a structured context document that includes project overview, architecture, conventions, environment variables, file structure, known gotchas, and hard rules. This ensures every AI coding session starts with accurate, comprehensive context about the codebase. The file is maintained as living documentation that evolves with the project rather than a static reference.`,
		metadata: {
			source: 'engineering',
			category: 'skills',
			title: 'AI engineering skills',
			evidence: 'listed'
		}
	},
	{
		text: `The portfolio chatbot's client uses Svelte 5 runes and its own small reader of the answer stream, so the browser loads no AI SDK and no Zod. The chat window is a native popover that is already in the page HTML, and the message thread loads when the visitor first uses the question area on the first screen or opens the chat. The interface shows a confidence line, source links that scroll to page sections, and follow-up suggestion buttons. While it waits for the first words it shows three dots, and the visitor can stop an answer.`,
		metadata: {
			source: 'engineering',
			category: 'projects',
			title: 'This website',
			evidence: 'small'
		}
	},

	// --- Philosophy ---
	{
		text: `Wen's development philosophy is rooted in "tacit knowledge" inspired by Michael Polanyi: skill is demonstrated through the artifact, not by listing credentials. His portfolio site itself is the proof of his capabilities. The code quality, design decisions, and technical choices all reflect engineering maturity.`,
		metadata: {
			source: 'philosophy',
			category: 'philosophy',
			title: 'Philosophy',
			evidence: 'listed'
		}
	},
	{
		text: `Wen follows a research-first, plan-in-markdown, execute-mechanically workflow. For non-trivial tasks, he writes findings to research files, creates detailed plans with assumptions, constraints, and verification strategies, then implements mechanically while marking progress. If an approach fails, he reverts and re-plans rather than patching.`,
		metadata: {
			source: 'philosophy',
			category: 'philosophy',
			title: 'Philosophy',
			evidence: 'listed'
		}
	},

	// --- Current Role (resume-derived, employer name intentionally omitted) ---
	{
		text: `Wen is currently a Full-Stack Developer at an education technology company in Phoenix, Arizona, from 2023 to present. He has 3+ years shipping production web apps and works at the frontier of AI-assisted development, getting real leverage out of LLMs in daily engineering by designing workflows, writing precise specs, and orchestrating agents to ship features faster without sacrificing quality.`,
		metadata: {
			source: 'current-role',
			category: 'experience',
			title: 'Current role',
			evidence: 'work'
		}
	},
	{
		text: `In his current Full-Stack Developer role, Wen architects AI-assisted development harnesses, custom agent profiles, MCP tool integrations, and phase-gated workflows that keep LLM output tightly aligned with requirements instead of drifting into confident hallucination. He turns vague product asks into typed specs and testable contracts before code gets written, through deliberate context engineering. The result is fewer iterations, cleaner pull requests, and predictable delivery.`,
		metadata: {
			source: 'current-role-workflow',
			category: 'experience',
			title: 'Agent workflows',
			evidence: 'work'
		}
	},
	{
		text: `Wen ships LLM-powered product features end-to-end: custom chatbots, RAG pipelines over domain data, streaming UX with completion-vs-truncation protocols, and output-contract validation that surfaces drift as warnings rather than silent corrections. He maintains a cross-session knowledge base that feeds agents hard-won debugging patterns (streaming protocols, effect races, LLM output validation, cache invariants), so AI tools learn from past mistakes instead of re-solving them.`,
		metadata: {
			source: 'current-role-llm-features',
			category: 'experience',
			title: 'LLM product features',
			evidence: 'work'
		}
	},
	{
		text: `Wen builds SvelteKit applications end-to-end for thousands of students: Svelte 5 rune state models, server-side rendering, Azure AD JWT + LDAP authentication, accessible mobile-first UI, MSSQL stored procedures behind pooled connection wrappers, and Docker + Azure Pipelines CI/CD across dev, QA, and prod environments. He is the go-to teammate for AI tooling adoption and for debugging non-obvious concurrency, streaming, and LLM-boundary failures.`,
		metadata: {
			source: 'current-role-sveltekit',
			category: 'experience',
			title: 'SvelteKit applications',
			evidence: 'work'
		}
	},

	{
		text: `At work, Wen created a retrieval-augmented (RAG) assistant for university students and had a first release ready in about a month. He later adapted it for faculty. As its primary developer he worked on every layer: the data pipeline, retrieval, the API, and a multi-turn chat interface that can be embedded in other pages.`,
		metadata: {
			source: 'current-role-rag-assistant',
			category: 'experience',
			title: 'Student RAG assistant',
			evidence: 'work'
		}
	},
	{
		text: `For that student RAG assistant, Wen built the content ingestion. It tidies site content, splits it into passages, computes their embeddings, and puts them in a search index. It detects what has changed and runs scheduled rebuilds, so that answers do not go stale. Retrieval pairs keyword search with vector search, so that exact terms and plainly worded questions both find the right material.`,
		metadata: {
			source: 'current-role-ingestion',
			category: 'experience',
			title: 'Student RAG assistant',
			evidence: 'work'
		}
	},
	{
		text: `To lower the risk of hallucination in the student RAG assistant, Wen made its answers rest on retrieved sources. Every citation is validated, and the assistant declines to answer when the supporting evidence is weak.`,
		metadata: {
			source: 'current-role-grounding',
			category: 'experience',
			title: 'Student RAG assistant',
			evidence: 'work'
		}
	},
	{
		text: `At work, Wen designed the evaluation process that guides model changes and raises answer quality after launch. Judges compare two versions without knowing which is which, the tests include held-out questions, and a second reviewer checks the result independently. The process stopped a model upgrade that answered worse, and Wen then reworked the prompt until the newer model met the bar.`,
		metadata: {
			source: 'current-role-evaluation',
			category: 'experience',
			title: 'Model evaluation',
			evidence: 'work'
		}
	},
	{
		text: `At work, Wen put guardrails around LLM calls. Content is classified in several layers, request rates and spending are capped, and a dashboard shows how good the answers are, what they cost, and what users say about them.`,
		metadata: {
			source: 'current-role-safety',
			category: 'experience',
			title: 'Safety and cost controls',
			evidence: 'work'
		}
	},
	{
		text: `At work, Wen also built an AI helper into an editor where people write curriculum together. It answers questions about whatever document is open, turns source material into a draft of a whole course, and inserts a suggestion only after the author has reviewed it.`,
		metadata: {
			source: 'current-role-curriculum-editor',
			category: 'experience',
			title: 'Curriculum editor assistant',
			evidence: 'work'
		}
	},
	{
		text: `At work, Wen built a prototype of a reusable knowledge service that makes internal wikis available through a search API. Its design goal is that a new team joins through configuration, with no new code.`,
		metadata: {
			source: 'current-role-knowledge-service',
			category: 'experience',
			title: 'Knowledge service prototype',
			evidence: 'work'
		}
	},
	{
		text: `Wen built multi-agent coding workflows at work in which planning, implementation, and review are separate stages. Automated gates keep work from moving forward until its checks pass.`,
		metadata: {
			source: 'current-role-multi-agent',
			category: 'experience',
			title: 'Agent workflows',
			evidence: 'work'
		}
	},

	// --- Prior Roles (resume-derived, company names intentionally omitted) ---
	{
		text: `Before his current role, Wen worked as a Full-Stack Developer from 2022 to 2023 on a production NFT marketplace built with Next.js, React, and Node.js. He owned the stack from API design to frontend rendering strategy, supported a live launch event with hundreds of concurrent users competing for a timed NFT drop, and cut perceived page load times by around 40% through static site generation on hot paths, dynamic route restructuring, and hover-triggered data pre-fetch. Earlier, from 2017 to 2018, he worked as a Frontend Web Developer and shipped a Request a Quote flow (JavaScript, Node.js with Express, SMTP) that doubled lead generation.`,
		metadata: {
			source: 'prior-roles',
			category: 'experience',
			title: 'Earlier roles',
			evidence: 'work'
		}
	},

	// --- Resume Tech Stack Summary ---
	{
		text: `Wen's production stack includes TypeScript, JavaScript, Python, Java, C++, C#, and Bash for languages; React, Next.js, Svelte and SvelteKit, Node.js, Express, and NestJS for application frameworks; and PostgreSQL, MySQL, MSSQL, and MongoDB for data. His infrastructure toolkit includes Docker, CI/CD pipelines, AWS, Azure DevOps, Vercel, Supabase, Nomad, and Git. For AI-assisted development he uses Claude Code, Codex, MCP, and multi-agent workflows, together with spec-first development, AI-assisted TDD, Agile and Scrum practice, and Retrieval-Augmented Generation patterns.`,
		metadata: {
			source: 'resume-tech-stack',
			category: 'skills',
			title: 'Tech stack',
			evidence: 'listed'
		}
	},

	// --- Education (school name intentionally omitted) ---
	{
		text: `Wen holds a Bachelor's degree in Computer Science, studying from 2018 to 2023 in Tempe, Arizona. His coursework covered data structures, algorithms, web development, and database management.`,
		metadata: {
			source: 'education',
			category: 'background',
			title: 'Education',
			evidence: 'listed'
		}
	},

	// --- Contact ---
	{
		text: `Wen can be reached by email at me@wenfang.dev. His personal site is wenfang.dev, and his public code lives at github.com/wenF7752.`,
		metadata: {
			source: 'contact',
			category: 'background',
			title: 'Contact',
			evidence: 'listed'
		}
	}
];
