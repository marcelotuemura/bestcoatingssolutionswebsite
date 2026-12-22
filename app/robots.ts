import type { MetadataRoute } from 'next';
import { siteConfig } from '@/config/site';

/** Private areas: customer portal, API, staff tools, customer billing links. */
export const PRIVATE_PATHS = ['/portal', '/api', '/media', '/c/'];

/**
 * AI search, assistant and training crawlers that are explicitly welcome on the
 * public site. A crawler that finds its own name ignores the `*` group, so this
 * group must repeat the private paths.
 */
export const AI_CRAWLERS = [
  // OpenAI: ChatGPT search, live browsing, training
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  // Anthropic: Claude search, live browsing, training
  'Claude-SearchBot',
  'Claude-User',
  'ClaudeBot',
  // Perplexity
  'PerplexityBot',
  'Perplexity-User',
  // Google Gemini and Apple Intelligence usage controls
  'Google-Extended',
  'Applebot-Extended',
  // Meta AI, Amazon, Common Crawl
  'meta-externalagent',
  'Amazonbot',
  'CCBot',
];

/**
 * Dynamic robots.txt: the public marketing site is open to search engines and
 * AI crawlers; private areas are closed to all of them.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: PRIVATE_PATHS },
      { userAgent: AI_CRAWLERS, allow: '/', disallow: PRIVATE_PATHS },
    ],
    sitemap: `${siteConfig.url}/sitemap.xml`,
    host: siteConfig.url,
  };
}
