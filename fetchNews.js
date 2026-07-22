import Parser from 'rss-parser';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenerativeAI } from '@google/generative-ai';

// .env 파일 로드
dotenv.config();

const parser = new Parser();
const RSS_URL = 'https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko';
const dataDir = path.join(process.cwd(), 'public', 'data');
const MAX_DAYS = 7;
const MAX_NEWS_ITEMS = 5;

// Gemini API 초기화
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

async function processNewsWithGemini(newsItems) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set in .env file.");
  }

  // 최신 gemini-2.5-flash 모델 사용 및 JSON 출력 모드 강제
  const model = genAI.getGenerativeModel({ 
    model: "gemini-2.5-flash",
    generationConfig: {
      responseMimeType: "application/json",
    }
  });

  const prompt = `
당신은 친절한 AI 라디오 아나운서이자 뉴스 큐레이터입니다.
아래 제공된 ${MAX_NEWS_ITEMS}개의 뉴스 기사 요약을 읽고, 시각장애인이나 운전자가 음성(TTS)으로 듣기 편하도록 대본 형식으로 재작성하여 JSON 배열 포맷으로 출력해주세요.

[입력 데이터]
${JSON.stringify(newsItems, null, 2)}

[요청 사항]
1. 각 뉴스는 반드시 아래 4개의 필드를 가져야 합니다.
   - "id": 1부터 시작하는 순번 (정수)
   - "originalTitle": 원본 기사의 제목 그대로 유지
   - "speakableTitle": TTS가 읽었을 때 한 문장으로 뉴스의 핵심을 명확히 전달하는 아나운서 스타일의 제목 (예: "한국은행이 기준금리를 3.5%로 동결했습니다.")
   - "detailedSummary": 사용자가 "이 뉴스에 대해 자세히 알려줘"라고 했을 때 읽어줄 3~4문장 분량의 구어체 아나운서 대본 (예: "~했습니다. ~할 전망입니다.")
2. 출력은 오직 JSON 형태여야 하며, 배열([])로 감싸주세요. 다른 마크다운 블록이나 텍스트는 일절 포함하지 마세요.
`;

  try {
    const result = await model.generateContent(prompt);
    const responseText = result.response.text();
    const enrichedNews = JSON.parse(responseText);
    
    // 원본 링크 및 퍼블리셔 정보 병합
    return enrichedNews.map((item, index) => ({
      ...item,
      link: newsItems[index]?.link || "",
      publisher: newsItems[index]?.publisher || "구글 뉴스"
    }));
  } catch (error) {
    console.error("Gemini API 처리 중 오류 발생:", error);
    throw error;
  }
}

async function fetchAndSaveNews() {
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    console.log(`Fetching news from: ${RSS_URL}`);
    const feed = await parser.parseURL(RSS_URL);
    
    // 상위 N개의 뉴스만 추출
    const rawNewsItems = feed.items.slice(0, MAX_NEWS_ITEMS).map(item => {
      const titleParts = item.title.split(' - ');
      const publisher = titleParts.length > 1 ? titleParts.pop() : '';
      const cleanTitle = titleParts.join(' - ');

      return {
        title: cleanTitle,
        publisher: publisher,
        link: item.link,
        contentSnippet: item.contentSnippet || ''
      };
    });

    console.log(`Extracted top ${MAX_NEWS_ITEMS} news items. Processing with Gemini API...`);
    const enrichedNewsItems = await processNewsWithGemini(rawNewsItems);

    const today = new Date();
    const kstOffset = 9 * 60 * 60 * 1000;
    const kstDate = new Date(today.getTime() + kstOffset);
    const dateString = kstDate.toISOString().split('T')[0];
    
    const filePath = path.join(dataDir, `${dateString}.json`);
    fs.writeFileSync(filePath, JSON.stringify(enrichedNewsItems, null, 2), 'utf-8');
    console.log(`Saved today's AI-enriched news: ${dateString}.json`);

    const files = fs.readdirSync(dataDir);
    const availableDates = [];
    const cutoffDate = new Date(kstDate.getTime() - (MAX_DAYS * 24 * 60 * 60 * 1000));
    const cutoffDateString = cutoffDate.toISOString().split('T')[0];

    files.forEach(file => {
      if (file === 'index.json' || !file.endsWith('.json')) return;

      const fileDateStr = file.replace('.json', '');
      if (fileDateStr < cutoffDateString) {
        fs.unlinkSync(path.join(dataDir, file));
        console.log(`Deleted old news: ${file}`);
      } else {
        availableDates.push(fileDateStr);
      }
    });

    availableDates.sort((a, b) => b.localeCompare(a));
    fs.writeFileSync(
      path.join(dataDir, 'index.json'), 
      JSON.stringify(availableDates, null, 2), 
      'utf-8'
    );
    console.log('Updated index.json successfully.');

  } catch (error) {
    console.error('Error fetching or saving news:', error);
    process.exit(1);
  }
}

fetchAndSaveNews();
