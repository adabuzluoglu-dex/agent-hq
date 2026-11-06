// The kinds of local AI app Agent HQ knows: where each listens out of the box
// and which protocol it speaks ("ollama": Ollama's own API; "openai": the
// OpenAI chat API at /v1). Any other server that speaks one of the two can
// be added as "custom". How to start each one is in the translations
// (localtype.<id>.how). Shared by the server and the interface.

export const LOCAL_TYPES = [
  { id: 'ollama', name: 'Ollama', port: 11434, protocol: 'ollama', site: 'https://ollama.com', icon: '🦙' },
  { id: 'lmstudio', name: 'LM Studio', port: 1234, protocol: 'openai', site: 'https://lmstudio.ai', icon: '🧪' },
  { id: 'llamacpp', name: 'llama.cpp', port: 8080, protocol: 'openai', site: 'https://github.com/ggml-org/llama.cpp', icon: '🦾' },
  { id: 'jan', name: 'Jan', port: 1337, protocol: 'openai', site: 'https://jan.ai', icon: '👋' },
  { id: 'localai', name: 'LocalAI', port: 8080, protocol: 'openai', site: 'https://localai.io', icon: '🏠' },
  { id: 'vllm', name: 'vLLM', port: 8000, protocol: 'openai', site: 'https://docs.vllm.ai', icon: '⚡' },
  { id: 'koboldcpp', name: 'KoboldCpp', port: 5001, protocol: 'openai', site: 'https://github.com/LostRuins/koboldcpp', icon: '🐉' },
  { id: 'textgen', name: 'text-generation-webui', port: 5000, protocol: 'openai', site: 'https://github.com/oobabooga/text-generation-webui', icon: '📝' },
  { id: 'gpt4all', name: 'GPT4All', port: 4891, protocol: 'openai', site: 'https://www.nomic.ai/gpt4all', icon: '🌍' },
  { id: 'llamafile', name: 'llamafile', port: 8080, protocol: 'openai', site: 'https://github.com/Mozilla-Ocho/llamafile', icon: '📦' },
  { id: 'msty', name: 'Msty', port: 10000, protocol: 'ollama', site: 'https://msty.app', icon: '💬' },
  { id: 'custom', name: '', port: 0, protocol: 'openai', site: '', icon: '🔧' },
];

export const localType = (id) => LOCAL_TYPES.find((x) => x.id === id) || LOCAL_TYPES.at(-1);
export const localTypeUrl = (type) => (type.port ? `http://127.0.0.1:${type.port}` : '');

// The kinds that listen on this address by default ("llama.cpp, LocalAI…" share 8080).
export function typesAt(url) {
  const port = Number(String(url).match(/:(\d+)(?:\/|$)/)?.[1] || 0);
  return LOCAL_TYPES.filter((x) => x.port && x.port === port);
}
