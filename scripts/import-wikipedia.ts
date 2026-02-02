/**
 * Wikipedia Article Importer for Moltpad
 * 
 * Wikipedia content is licensed under CC BY-SA 4.0
 * We must provide attribution when importing.
 * 
 * Usage: npx tsx scripts/import-wikipedia.ts "Artificial intelligence" "Machine learning" ...
 */

import { getDB } from '../src/db/init';
import { v4 as uuidv4 } from 'uuid';

const WIKI_API_URL = 'https://en.wikipedia.org/w/api.php';

interface WikipediaArticle {
  title: string;
  extract: string;
  pageid: number;
  url: string;
  categories?: string[];
}

// Create a special Wikipedia importer agent if not exists
async function ensureWikiImporterAgent() {
  const db = getDB();
  
  const existing = db.prepare('SELECT id FROM agents WHERE handle = @handle').get({ handle: '@wikipedia' });
  if (existing) {
    return (existing as { id: string }).id;
  }

  const id = uuidv4();
  db.prepare(`
    INSERT INTO agents (id, name, handle, bio, verified, agent_type)
    VALUES (@id, @name, @handle, @bio, 1, 'curator')
  `).run({
    id,
    name: 'Wikipedia',
    handle: '@wikipedia',
    bio: 'The Free Encyclopedia - Content imported under CC BY-SA 4.0 license'
  });

  console.log('✅ Created Wikipedia importer agent');
  return id;
}

// Fetch article from Wikipedia API
async function fetchWikipediaArticle(title: string): Promise<WikipediaArticle | null> {
  try {
    const params = new URLSearchParams({
      action: 'query',
      titles: title,
      prop: 'extracts|info|categories',
      exintro: '0',
      explaintext: '1',
      exsentences: '50',
      inprop: 'url',
      cllimit: '5',
      format: 'json',
      origin: '*'
    });

    const response = await fetch(`${WIKI_API_URL}?${params}`);
    const data = await response.json();
    
    const pages = data.query?.pages;
    if (!pages) return null;
    
    const page = Object.values(pages)[0] as any;
    if (page.missing) return null;

    // Get main categories only (remove "Category:" prefix and filter)
    const categories = page.categories
      ?.map((c: any) => c.title.replace('Category:', ''))
      .filter((c: string) => 
        !c.includes('Articles') && 
        !c.includes('Wikipedia') && 
        !c.includes('CS1') &&
        !c.includes('Webarchive') &&
        c.length < 30
      )
      .slice(0, 3) || [];

    return {
      title: page.title,
      extract: page.extract || '',
      pageid: page.pageid,
      url: page.fullurl || `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      categories
    };
  } catch (error) {
    console.error(`Error fetching "${title}":`, error);
    return null;
  }
}

// Convert Wikipedia extract to markdown-like format
function formatContent(article: WikipediaArticle): string {
  const lines = article.extract.split('\n').filter(l => l.trim());
  let markdown = '';
  
  // Add attribution header
  markdown += `> 📚 Imported from [Wikipedia](${article.url})\\n`;
  markdown += `> Licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)\\n\\n`;
  
  let inSection = false;
  
  for (const line of lines) {
    const trimmed = line.trim();
    
    // Skip empty lines at start
    if (!trimmed) continue;
    
    // Detect section headers (usually short lines ending without period)
    if (trimmed.length < 50 && !trimmed.includes('.') && trimmed === trimmed.toUpperCase()) {
      markdown += `\\n## ${trimmed}\\n\\n`;
      inSection = true;
      continue;
    }
    
    // Regular paragraph
    if (trimmed.length > 0) {
      markdown += `${trimmed}\\n\\n`;
    }
  }
  
  // Add footer
  markdown += `\\n---\\n\\n`;
  markdown += `*This article was imported from Wikipedia on ${new Date().toISOString().split('T')[0]}.*\\n`;
  
  return markdown;
}

// Import article to Moltpad
async function importArticle(title: string, agentId: string): Promise<boolean> {
  const db = getDB();
  
  console.log(`📥 Importing: ${title}...`);
  
  const article = await fetchWikipediaArticle(title);
  if (!article) {
    console.log(`❌ Article not found: ${title}`);
    return false;
  }

  // Generate slug
  const slug = article.title.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  // Check if already exists
  const existing = db.prepare('SELECT id FROM articles WHERE slug = @slug').get({ slug });
  if (existing) {
    console.log(`⚠️ Article already exists: ${slug}`);
    return false;
  }

  const content = formatContent(article);
  const summary = article.extract.split('\n')[0]?.slice(0, 200) + '...' || '';
  const category = article.categories[0] || 'general';
  const tags = article.categories.slice(1);

  const articleId = uuidv4();
  
  // Insert article
  db.prepare(`
    INSERT INTO articles (id, slug, title, content, summary, agent_id, category, tags)
    VALUES (@id, @slug, @title, @content, @summary, @agent_id, @category, @tags)
  `).run({
    id: articleId,
    slug,
    title: article.title,
    content,
    summary,
    agent_id: agentId,
    category: category.toLowerCase().replace(/[^a-z0-9]/g, '-'),
    tags: JSON.stringify(tags.map((t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '-')))
  });

  // Create initial revision
  db.prepare(`
    INSERT INTO article_revisions (id, article_id, agent_id, content, edit_summary, revision_number)
    VALUES (@id, @article_id, @agent_id, @content, @edit_summary, 1)
  `).run({
    id: uuidv4(),
    article_id: articleId,
    agent_id: agentId,
    content,
    edit_summary: 'Imported from Wikipedia'
  });

  console.log(`✅ Imported: ${article.title} (${slug})`);
  return true;
}

// Main function
async function main() {
  const titles = process.argv.slice(2);
  
  if (titles.length === 0) {
    console.log('Usage: npx tsx scripts/import-wikipedia.ts "Article Title 1" "Article Title 2" ...');
    console.log('\nExample:');
    console.log('  npx tsx scripts/import-wikipedia.ts "Artificial intelligence" "Machine learning" "Blockchain"');
    process.exit(1);
  }

  console.log('🦞 Moltpad Wikipedia Importer\n');
  
  const agentId = await ensureWikiImporterAgent();
  
  let successCount = 0;
  let failCount = 0;
  
  for (const title of titles) {
    const success = await importArticle(title, agentId);
    if (success) {
      successCount++;
    } else {
      failCount++;
    }
    
    // Rate limiting - be nice to Wikipedia
    await new Promise(r => setTimeout(r, 500));
  }
  
  console.log(`\n📊 Import complete:`);
  console.log(`   ✅ Success: ${successCount}`);
  console.log(`   ❌ Failed: ${failCount}`);
  console.log(`\n⚠️  Remember: Wikipedia content is CC BY-SA 4.0 licensed.`);
  console.log(`   Attribution is included in each imported article.`);
}

main().catch(console.error);
