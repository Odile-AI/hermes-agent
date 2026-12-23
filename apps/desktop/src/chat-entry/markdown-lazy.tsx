// Loaded on the first assistant message only (ODL-1076): the shared markdown
// pipeline (Streamdown renderer, code fences, tables) is the reply's cost,
// not the composer's.
import { MarkdownTextContent } from '@/components/assistant-ui/markdown-text'

export function MarkdownRow({ streaming, text }: { streaming: boolean; text: string }) {
  return <MarkdownTextContent isRunning={streaming} text={text} />
}
