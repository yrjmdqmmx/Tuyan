// The search-only JSON projection in Vite's journal-display-fields plugin.
declare module '*journal-books.json?aliases' {
  const books: Record<string, { aliases: string[] }>;
  export default books;
}
