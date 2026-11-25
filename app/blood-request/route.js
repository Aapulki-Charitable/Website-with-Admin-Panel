import fs from 'fs';
import path from 'path';

// Serves the standalone blood request application page at /blood-request.
export function GET() {
  const html = fs.readFileSync(path.join(process.cwd(), 'content', 'blood-request.html'), 'utf8');
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
