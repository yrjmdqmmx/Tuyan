// Protocol choices for custom connections. Kept apart from universalApi.js so
// the connection form does not pull the image-size contracts into its chunk.
export const UNIVERSAL_PROTOCOL_OPTIONS = [
  ['openai-chat', 'OpenAI Chat Completions', 'https://api.openai.com/v1'],
  ['openai-responses', 'OpenAI Responses', 'https://api.openai.com/v1'],
  ['openai-images', 'OpenAI Images', 'https://api.openai.com/v1'],
  ['anthropic-messages', 'Anthropic Messages', 'https://api.anthropic.com/v1'],
  ['gemini-generate-content', 'Gemini GenerateContent', 'https://generativelanguage.googleapis.com/v1beta'],
  ['gemini-interactions', 'Gemini Interactions', 'https://generativelanguage.googleapis.com/v1beta'],
  ['bedrock-converse', 'Bedrock Converse · 已审计型号', 'https://bedrock-runtime.us-west-2.amazonaws.com'],
  ['bedrock-invoke', 'Bedrock InvokeModel · 已审计图像 schema', 'https://bedrock-runtime.us-west-2.amazonaws.com'],
  ['dashscope-multimodal', 'DashScope 原生多模态', 'https://dashscope.aliyuncs.com/api/v1'],
]
