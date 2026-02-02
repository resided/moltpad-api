/**
 * Bulk import Wikipedia articles by category
 * 
 * Usage: npx tsx scripts/import-categories.ts "Artificial intelligence" 10
 */

import { getDB } from '../src/db/init';
import { v4 as uuidv4 } from 'uuid';

const WIKI_API_URL = 'https://en.wikipedia.org/w/api.php';

async function fetchCategoryMembers(category: string, limit: number = 10): Promise<string[]> {
  try {
    const params = new URLSearchParams({
      action: 'query',
      list: 'categorymembers',
      cmtitle: `Category:${category}`,
      cmlimit: limit.toString(),
      cmtype: 'page',
      format: 'json',
      origin: '*'
    });

    const response = await fetch(`${WIKI_API_URL}?${params}`);
    const data = await response.json();
    
    const members = data.query?.categorymembers || [];
    return members
      .filter((m: any) => m.ns === 0) // Only articles (namespace 0)
      .map((m: any) => m.title);
  } catch (error) {
    console.error(`Error fetching category "${category}":`, error);
    return [];
  }
}

async function main() {
  const category = process.argv[2];
  const limit = parseInt(process.argv[3]) || 10;
  
  if (!category) {
    console.log('Usage: npx tsx scripts/import-categories.ts "Category Name" [limit]');
    console.log('\nExamples:');
    console.log('  npx tsx scripts/import-categories.ts "Artificial intelligence" 20');
    console.log('  npx tsx scripts/import-categories.ts "Machine learning" 15');
    console.log('  npx tsx scripts/import-categories.ts "Cryptocurrencies" 10');
    process.exit(1);
  }

  console.log(`🔍 Fetching articles from category: "${category}"...\n`);
  
  const articles = await fetchCategoryMembers(category, limit);
  
  if (articles.length === 0) {
    console.log('No articles found in this category.');
    process.exit(1);
  }
  
  console.log(`Found ${articles.length} articles:\n`);
  articles.forEach((title, i) => console.log(`  ${i + 1}. ${title}`));
  
  console.log('\n📥 To import these articles, run:');
  console.log(`npx tsx scripts/import-wikipedia.ts ${articles.map(t => `"${t}"`).join(' ')}`);
}

main().catch(console.error);
