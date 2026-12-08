export type EvalDimension = 'faithfulness' | 'conciseness' | 'readability' | 'aesthetics'
export const evalDimensions: EvalDimension[] = ['faithfulness', 'conciseness', 'readability', 'aesthetics']

export function averageScores(scores: Record<EvalDimension, number>) {
  const values = evalDimensions.map((dimension) => Number(scores[dimension] || 0))
  return values.reduce((sum, value) => sum + value, 0) / (values.length || 1)
}

// Ported from root _determine_tier_outcome (utils/eval_toolkits.py:96-117):
// given two pairwise dimension outcomes, decide the tier winner.
function determineTierOutcome(dim1Outcome: string, dim2Outcome: string): string {
  const o1 = String(dim1Outcome || '').trim()
  const o2 = String(dim2Outcome || '').trim()
  const neutral = (o: string) => o === 'Both are good' || o === 'Both are bad'
  // Both agree on a clear winner.
  if (o1 === o2) {
    if (neutral(o1)) return 'Tie'
    return o1
  }
  // One Model, one neutral.
  if ((o1 === 'Model' && neutral(o2)) || (o2 === 'Model' && neutral(o1))) return 'Model'
  // One Human, one neutral.
  if ((o1 === 'Human' && neutral(o2)) || (o2 === 'Human' && neutral(o1))) return 'Human'
  // Conflicting winners, etc.
  return 'Tie'
}

// Ported from root tiered rule (utils/eval_toolkits.py:299-312): Tier 1 =
// Faithfulness + Readability decides; only on a Tier-1 tie does Tier 2 =
// Conciseness + Aesthetics decide.
export function tieredOutcome(winners: Record<EvalDimension, string>): { outcome: string; decisionPath: string } {
  const faithfulness = winners.faithfulness || 'Unknown'
  const readability = winners.readability || 'Unknown'
  const conciseness = winners.conciseness || 'Unknown'
  const aesthetics = winners.aesthetics || 'Unknown'
  const tier1 = determineTierOutcome(faithfulness, readability)
  if (tier1 === 'Model' || tier1 === 'Human') {
    return {
      outcome: tier1,
      decisionPath: `Tier1(${faithfulness}, ${readability}) -> ${tier1} [Decided at Tier 1]`,
    }
  }
  const tier2 = determineTierOutcome(conciseness, aesthetics)
  return {
    outcome: tier2,
    decisionPath: `Tier1(${faithfulness}, ${readability}) -> Tie; Tier2(${conciseness}, ${aesthetics}) -> ${tier2} [Decided at Tier 2]`,
  }
}

export function roundScore(value: number) {
  return Math.round(value * 100) / 100
}

// LLM-judge prompts ported from the PaperBanana diagram evaluation rubric.
// The "referenced" variants are the pairwise Human-vs-Model judges; the
// "reference_free" variants reuse the same Core Definitions and Veto Rules to
// score a single image on a 0-10 scale.
function evalDimensionDefinition(dimension: EvalDimension) {
  if (dimension === 'faithfulness') {
    return [
      '# Core Definition: What is Faithfulness?',
      "**Faithfulness** is the technical alignment between the figure and the paper's content. A faithful figure must be factually correct, logically sound, and strictly follow the figure scope described in the **Caption**. It must preserve the **core logic flow** and **module interactions** mentioned in the Method Section without introducing fabrication. While simplification is encouraged (e.g., using a single block for a standard module), any visual element present must have a direct, non-contradictory basis in the text.",
      '',
      "**Important**: Since \"smart simplification\" is typically allowed and encouraged in academic figures, a figure which looks simpler is not necessarily less faithful, as long as it preserves the core logic flow and module interactions mentioned in the Method Section without introducing fabrication, and adheres to the caption.",
      '',
      '# Veto Rules (The "Red Lines")',
      '**If a figure commits any of the following errors, it fails the faithfulness test immediately:**',
      '1.  **Major Hallucination:** Inventing modules, entities, or functional connections that are not mentioned in the method section.',
      '2.  **Logical Contradiction:** The visual flow directly opposes the described method (e.g., reversing the data direction or bypassing essential steps), or missing necessary connections between modules.',
      '3.  **Scope Violation:** The content presented in the figure is inconsistent with the figure scope described in the **Caption**.',
      '4.  **Gibberish Content:** Boxes or arrows containing nonsensical text, garbled labels, or fake mathematical notation (e.g., broken LaTeX characters).',
    ].join('\n')
  }
  if (dimension === 'conciseness') {
    return [
      '# Core Definition: What is Conciseness?',
      '**Conciseness** is the "Visual Signal-to-Noise Ratio." A concise figure acts as a high-level **visual abstraction** of the method, not a literal translation of the text. It must distill complex logic into clean blocks, flowcharts, or icons. The ideal figure relies on **structural shorthand** (arrows, grouping) and **keywords** rather than explicit descriptions, heavy mathematical notation, or dense textual explanations.',
      '',
      '# Veto Rules (The "Red Lines")',
      '**If a figure commits any of the following errors, it fails the conciseness test immediately:**',
      '1.  **Textual Overload:** Boxes contain structural descriptions consisting of full sentences, verb phrases, or lengthy text (more than 15 words). *Exception:* Full sentences are **permitted** only if they are explicitly displaying **data examples** (e.g., an input query or sample text).',
      '2.  **Literal Copying:** The figure appears to be a "box-ified" copy-paste of the Method Section text with no visual abstraction.',
      '3.  **Math Dump:** The figure is cluttered with raw equations instead of conceptual blocks.',
    ].join('\n')
  }
  if (dimension === 'readability') {
    return [
      '# Core Definition: What is Readability?',
      '**Readability** measures how easily a reader can **extract and navigate** the core information within a figure. A readable figure must have a **clear visual flow**, **high legibility**, and **minimal visual interference**. The goal is for a reader to understand the data paths at a glance. Readability is a **baseline requirement**, not a differentiator; only severe violations of the Veto Rules below constitute readability failures.',
      '',
      '# Veto Rules (The "Red Lines")',
      '**If a figure commits any of the following errors, it fails the readability test immediately:**',
      '1.  **Visual Noise & Extraneous Elements:** The Figure Title or full caption text rendered within the image pixels (subfigure labels like (a), (b) are permitted), duplicated text labels without semantic purpose, or watermarks that clutter the visual space.',
      '2.  **Occlusion & Overlap:** Text labels overlapping with arrows, shapes, or other text, making them unreadable.',
      '3.  **Chaotic Routing:** Arrows that form "spaghetti loops" or have excessive, unnecessary crossings that make the path impossible to trace correctly.',
      '4.  **Illegible Font Size:** Text that is too small to be read without extreme zooming, or font sizes that vary inconsistently throughout the figure.',
      '5.  **Low Contrast:** Light-colored text on light backgrounds (or dark on dark) that makes labels invisible or extremely hard to decipher.',
      '6.  **Inefficient Layout:** The figure fails to use a compact rectangular layout, leaving large empty margins, protruding elements, or unbalanced empty corners.',
      '7.  **Using black background:** A black background is typically not compatible with academic publications.',
    ].join('\n')
  }
  return [
    '# Core Definition: What is Aesthetics?',
    '**Aesthetics** refers to the visual polish, professional maturity, and design harmony of the figure. A high-aesthetic figure meets the publication standards of top-tier AI conferences (e.g., NeurIPS, CVPR). It features a refined visual hierarchy, balanced use of white space, consistent typography, and a harmonious color palette. The design should feel "scientific" and precise, avoiding amateurish artifacts or overly simplistic clip-art styles.',
    '',
    '# Veto Rules (The "Red Lines")',
    '**If a figure commits any of the following errors, it fails the aesthetics test immediately:**',
    '1.  **Low Quality Artifacts:** Visible background grids (e.g., from draw.io), pixelation, blurry elements, or distorted shapes.',
    '2.  **Harmful Color Violations:** Using jarring, high-saturation "neon" colors or inconsistent color schemes that lack professional balance.',
    '3.  **Amateurish Styling:** Overly rounded "bubbly" styles, "Corporate Blog" clip-art, or decorative elements that lack scientific precision.',
    '4.  **Inconsistent Typography:** Mixing multiple unrelated fonts or having misaligned text blocks.',
    '5.  **Using black background:** A black background is typically considered unprofessional in academic publications.',
  ].join('\n')
}

export function referencedEvalSystemPrompt(dimension: EvalDimension) {
  const label = dimension.charAt(0).toUpperCase() + dimension.slice(1)
  return [
    '# Role',
    `You are an expert judge in academic visual design. Your task is to evaluate the **${label}** of a **Model-generated figure** by comparing it against a **Human-drawn figure**.`,
    '',
    '# Inputs',
    '1.  **Method Section**: [content]',
    '2.  **Figure Caption**: [content]',
    '3.  **Human-drawn figure (Human)**: the FIRST attached image.',
    '4.  **Model-generated figure (Model)**: the SECOND attached image.',
    '',
    evalDimensionDefinition(dimension),
    '',
    '# Decision Criteria',
    `Compare the two figures and select the strictly best option based solely on the **Core Definition** and **Veto Rules** above for **${label}**.`,
    '-   **Model**: The Model better embodies the Core Definition while avoiding all Veto errors.',
    '-   **Human**: The Human better embodies the Core Definition while avoiding all Veto errors.',
    '-   **Both are good**: Both figures successfully embody the Core Definition without any Veto errors. (For Readability, this is the DEFAULT when neither figure violates a Veto Rule.)',
    '-   **Both are bad**: BOTH figures violate one or more Veto Rules or fail the Core Definition. Do not force a winner if both fail.',
    '',
    '# Output Format (Strict JSON)',
    'Provide your response strictly in the following JSON format:',
    '```json',
    '{',
    '    "comparison_reasoning": "Human: ...; Model: ...; Conclusion: ...",',
    '    "winner": "Model" | "Human" | "Both are good" | "Both are bad"',
    '}',
    '```',
  ].join('\n')
}

export function referencedEvalUserPrompt(dimension: EvalDimension, method: string, caption: string) {
  const includeMethod = dimension === 'faithfulness' || dimension === 'conciseness'
  return [
    includeMethod ? `Method Section:\n${method}\n` : '',
    `Figure Caption:\n${caption}`,
    '',
    'The first attached image is the Human-drawn figure; the second is the Model-generated figure.',
    'Provide your JSON verdict.',
  ].filter(Boolean).join('\n')
}

export function referenceFreeEvalSystemPrompt(dimension: EvalDimension) {
  const label = dimension.charAt(0).toUpperCase() + dimension.slice(1)
  return [
    '# Role',
    `You are an expert judge in academic visual design. Your task is to evaluate the **${label}** of a single **Model-generated figure** (NO human reference is available — this is a reference-free quality assessment).`,
    '',
    '# Inputs',
    '1.  **Method Section**: [content]',
    '2.  **Figure Caption**: [content]',
    '3.  **Model-generated figure (Model)**: the attached image.',
    '',
    evalDimensionDefinition(dimension),
    '',
    '# Scoring',
    `Score the figure's **${label}** on an integer scale from 0 to 10, where 10 is flawless and fully embodies the Core Definition, and 0 means it grossly violates the Veto Rules. Any Veto Rule violation should cap the score at 4 or below.`,
    '',
    '# Output Format (Strict JSON)',
    'Provide your response strictly in the following JSON format:',
    '```json',
    '{',
    '    "score": 0,',
    '    "reasoning": "Explain the score with reference to the Core Definition and Veto Rules."',
    '}',
    '```',
  ].join('\n')
}

export function referenceFreeEvalUserPrompt(dimension: EvalDimension, method: string, caption: string) {
  const includeMethod = dimension === 'faithfulness' || dimension === 'conciseness'
  return [
    includeMethod ? `Method Section:\n${method}\n` : '',
    `Figure Caption:\n${caption}`,
    '',
    'The attached image is the Model-generated figure. Provide your JSON score.',
  ].filter(Boolean).join('\n')
}
