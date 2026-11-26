// Speech -> words -> plan.
// Free by default: Whisper and an open model on Cloudflare Workers AI.
// If ANTHROPIC_API_KEY is set, Claude Haiku does the understanding instead.
import Anthropic from '@anthropic-ai/sdk';
import { weekday } from '../public/js/shared/dates.js';
import { mockParse } from './mock-ai.js';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['create', 'update', 'delete', 'unclear'] },
    target_id: { type: ['string', 'null'] },
    owner: { type: 'string', enum: ['dad', 'hersh', 'both'] },
    title_en: { type: 'string' },
    title_gu: { type: 'string' },
    all_day: { type: 'boolean' },
    start_date: { type: ['string', 'null'] },
    start_time: { type: ['string', 'null'] },
    end_date: { type: ['string', 'null'] },
    end_time: { type: ['string', 'null'] },
    repeat: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly', 'yearly'] },
    reminder_minutes: { type: ['integer', 'null'] },
    location: { type: ['string', 'null'] },
    notes: { type: ['string', 'null'] },
    question_en: { type: ['string', 'null'] },
    question_gu: { type: ['string', 'null'] }
  },
  required: ['action', 'target_id', 'owner', 'title_en', 'title_gu', 'all_day', 'start_date', 'start_time',
    'end_date', 'end_time', 'repeat', 'reminder_minutes', 'location', 'notes', 'question_en', 'question_gu'],
  additionalProperties: false
};

/** Base64-encode bytes without blowing the stack on long recordings. */
function toBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

export async function transcribe(env, audioBytes) {
  if (env.MOCK_AI) return 'dentist on tuesday at 3pm';
  const result = await env.AI.run(env.WHISPER_MODEL || '@cf/openai/whisper-large-v3-turbo', {
    audio: toBase64(audioBytes),
    task: 'transcribe',
    vad_filter: true,
    // A hint about what people say helps Whisper with mixed Gujarati and English.
    initial_prompt: 'Gujarati and English mixed. Family diary: dentist, doctor, mandir, golf, dinner, Masi, Tuesday ma, vage.'
  });
  return (result && result.text ? String(result.text) : '').trim();
}

export function buildPrompt({ speaker, now, upcoming, names }) {
  const other = speaker === 'dad' ? 'hersh' : 'dad';
  const list = upcoming.length
    ? upcoming.map((e) => `- id ${e.id}: ${e.title_en || e.title_gu} (${e.owner}) ${e.start} to ${e.end}${e.repeat !== 'none' ? `, repeats ${e.repeat}` : ''}`).join('\n')
    : '- (none)';
  return `You turn what someone says into a calendar plan for the Punjani family's shared diary.
There are two people: "dad" (${names.dad}) and "hersh" (${names.hersh}, his son). The speaker is "${speaker}".
People often mix Gujarati and English, sometimes written in English letters ("Tuesday ma dentist che, three vage" = dentist on Tuesday at 3).

Today is ${DAY_NAMES[weekday(now.date)]} ${now.date}. The time now is ${now.time} (UK time). Work out real dates from words like "tomorrow", "Saturday", "next week", "parso" (day after tomorrow), "kale" (tomorrow, or yesterday if the plan is in the past; prefer tomorrow).
A weekday name means the next one after today (today counts only if the time hasn't passed).

Rules:
- action "create" for a new plan. "update" if they change an existing plan (move, rename, new time); "delete" if they cancel one. Put that plan's id in target_id. Use "unclear" only if you cannot tell what plan they mean, and ask a short question in question_en and question_gu.
- owner: the speaker unless they say it's for ${other} ("${names[other]} has...") or for both of them ("we", "family", "both", "aapde").
- title_en: a short English name, like "Dentist appointment" or "Golf with Ravi". title_gu: the same name in Gujarati script (ગુજરાતી), e.g. "ડેન્ટિસ્ટ એપોઇન્ટમેન્ટ". Keep English words people use as they are, written in Gujarati script.
- Times are 24-hour "HH:MM". If no time is given, make it all_day true with start_time null. If a start time but no end time is given, leave end_time null.
- "half three" = 15:30 in the afternoon. Bare numbers 1 to 7 usually mean afternoon/evening (pm) unless they say morning ("savare").
- repeat: "every week" = weekly, "every day" = daily, "every month" = monthly, birthdays and anniversaries = yearly. Otherwise "none".
- reminder_minutes only if they ask to be reminded (e.g. "remind me an hour before" = 60). Otherwise null.
- For update, fill every field with the plan's NEW values (copy unchanged ones from the existing plan).

Plans coming up:
${list}

Reply with JSON only.`;
}

function parseJsonLoose(value) {
  if (value && typeof value === 'object') return value;
  const text = String(value || '');
  const startIdx = text.indexOf('{');
  const endIdx = text.lastIndexOf('}');
  if (startIdx === -1 || endIdx === -1) throw new Error('No JSON in model reply');
  return JSON.parse(text.slice(startIdx, endIdx + 1));
}

async function parseWithWorkersAi(env, system, text) {
  const result = await env.AI.run(env.PARSE_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: text }
    ],
    response_format: { type: 'json_schema', json_schema: PLAN_SCHEMA },
    max_tokens: 600,
    temperature: 0.1
  });
  return parseJsonLoose(result && result.response !== undefined ? result.response : result);
}

async function parseWithClaude(env, system, text) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 2000,
    system,
    messages: [{ role: 'user', content: text }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: PLAN_SCHEMA } }
  });
  if (response.stop_reason === 'refusal') throw new Error('The model declined this request');
  const block = response.content.find((b) => b.type === 'text');
  return parseJsonLoose(block ? block.text : '');
}

/** Returns the raw AI answer (validated later by draftFromAi). */
export async function understand(env, { text, speaker, now, upcoming, names }) {
  if (env.MOCK_AI) return mockParse(text, { speaker, now });
  const system = buildPrompt({ speaker, now, upcoming, names });
  if (env.ANTHROPIC_API_KEY) return parseWithClaude(env, system, text);
  return parseWithWorkersAi(env, system, text);
}
