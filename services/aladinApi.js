/**
 * Book Service
 * - 검색: Kakao Book Search API (https://dapi.kakao.com/v3/search/book)
 * - 페이지 수 / 카테고리 (국내): 국립중앙도서관 ISBN 서지정보 API (https://www.nl.go.kr/seoji/SearchApi.do)
 * - 페이지 수 / 카테고리 (외국): Google Books API (https://www.googleapis.com/books/v1/volumes)
 * - 캐시: Firestore books/{isbn}
 */

import { db } from './firebase';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

const KAKAO_API_KEY = process.env.EXPO_PUBLIC_KAKAO_API_KEY;
const NL_API_KEY = process.env.EXPO_PUBLIC_NL_SEOJI_API_KEY;
const GOOGLE_BOOKS_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_BOOKS_API_KEY;
export const ENABLE_GOOGLE_BOOKS = true;

const KAKAO_BASE_URL = 'https://dapi.kakao.com/v3/search/book';
const NL_BASE_URL = 'https://www.nl.go.kr/seoji/SearchApi.do';
const GOOGLE_BOOKS_URL = 'https://www.googleapis.com/books/v1/volumes';
let googleBooksBlocked = false; // 429/네트워크 오류 시 해당 세션 전체 차단

// ─── 유틸 (외부에서 import하는 곳 있어서 유지) ──────────────────────────────

export function cleanBookText(str) {
  if (!str) return '';
  return str
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .trim();
}

// 하위 호환 — BookDetail.js, BottomNavigation.js 등 기존 import 유지
export const decodeHtml = cleanBookText;

export function cleanAuthorName(authorString) {
  if (!authorString) return '';
  return authorString.split(',')[0].replace(/\s*\([^)]*\)/g, '').trim();
}

export function formatAuthorForDetail(authorString) {
  if (!authorString) return [];
  return authorString.split(',').map(part => {
    const roleMatch = part.trim().match(/\(([^)]+)\)/);
    const name = part.replace(/\s*\([^)]*\)/g, '').trim();
    const role = roleMatch?.[1];
    return { name, role: role && role !== '지은이' ? role : null };
  });
}

// ─── CATEGORY_LIST (WeeklyBestDetail 화면에서 import) ───────────────────────

export const CATEGORY_LIST = [
  { id: 0,     name: '종합',    label: '종합',    subs: [] },
  { id: 1,     name: '문학',    label: '문학',    subs: [] },
  { id: 336,   name: '자기계발', label: '자기계발', subs: [
    { id: 336,  label: '전체' }, { id: 70214, label: '성공' },
    { id: 70211, label: '행복론' }, { id: 2951, label: '인간관계' },
    { id: 70236, label: '힐링' }, { id: 2943, label: '취업/진로' },
  ]},
  { id: 170,   name: '경제/경영', label: '경제/경영', subs: [
    { id: 170, label: '전체' }, { id: 3057, label: '경제학/경제일반' },
    { id: 2172, label: '기업 경영' }, { id: 261, label: '마케팅/세일즈' },
    { id: 172, label: '재테크/투자' },
  ]},
  { id: 656,   name: '인문',    label: '인문',    subs: [
    { id: 656, label: '인문학' }, { id: 74, label: '역사' },
    { id: 798, label: '사회과학' }, { id: 987, label: '과학' },
  ]},
  { id: 55890, name: '건강/뷰티', label: '건강/뷰티', subs: [
    { id: 55890, label: '전체' }, { id: 53521, label: '건강정보' },
    { id: 53514, label: '다이어트' }, { id: 53517, label: '정신건강' },
  ]},
];

// ─── 내부 헬퍼 ──────────────────────────────────────────────────────────────

function parseIsbn13(isbnString) {
  if (!isbnString) return '';
  const parts = isbnString.trim().split(/\s+/);
  return parts.find(s => s.length === 13) || parts[0] || '';
}

function enlargeThumbnail(url) {
  if (!url) return null;
  return url.replace(/\/thumb\/R\d+x\d+[^/]*\//, '/thumb/R300x0.q85/');
}

function mapKakaoDoc(item) {
  const cover = enlargeThumbnail(item.thumbnail);
  return {
    title: cleanBookText(item.title || ''),
    author: cleanBookText(item.authors?.join(', ') || ''),
    coverImage: cover,
    cover,
    isbn: parseIsbn13(item.isbn),
    publisher: cleanBookText(item.publisher || ''),
    pubDate: item.datetime ? item.datetime.substring(0, 10) : '',
    description: cleanBookText(item.contents || ''),
    priceStandard: item.price || 0,
    priceSales: item.sale_price > 0 ? item.sale_price : (item.price || 0),
    link: item.url || '',
  };
}

async function kakaoRequest(query, target, size = 20) {
  const params = new URLSearchParams({ query, size: String(Math.min(size, 50)) });
  if (target) params.set('target', target);

  const response = await fetch(`${KAKAO_BASE_URL}?${params}`, {
    headers: { Authorization: `KakaoAK ${KAKAO_API_KEY}` },
  });
  if (!response.ok) throw new Error(`Kakao API 오류: ${response.status}`);
  return response.json();
}

// NL EA_ADD_CODE → 앱 카테고리 매핑
// 5자리: [1]=독자대상 [2]=발행형태 [3][4]=내용분류 [5]=무시
// 반환값: 카테고리 문자열 | ''(분류 없음, 종합만) | null(노출 제외)
function mapEaAddCodeToCategory(eaAddCode) {
  if (!eaAddCode) return '';
  const code = String(eaAddCode).trim();
  if (code.length < 4) return '';

  const d1 = code[0]; // 독자대상
  const d2 = code[1]; // 발행형태
  const cn = parseInt(code.slice(2, 4), 10); // 내용분류 두 자리

  // 노출 제외: 아동(7), 학습참고서(5·6) / 전자출판물(5), 그림책·만화(7)
  if ('567'.includes(d1)) return null;
  if ('57'.includes(d2)) return null;

  if (cn >= 80 && cn <= 89) return '문학';
  if (cn === 19) return '자기계발';
  if (cn === 32) return '경제/경영';
  if (cn === 51 || cn === 59 || cn === 69) return '건강/뷰티';
  if ((cn >= 10 && cn <= 18) ||
      (cn >= 20 && cn <= 29) ||
      (cn >= 30 && cn <= 39 && cn !== 32) ||
      (cn >= 40 && cn <= 49) ||
      (cn >= 90 && cn <= 99)) return '인문';

  // 0x, 5x(51·59 제외), 6x(69 제외), 7x → 분류 없음(종합)
  return '';
}

// 한국 ISBN 여부 (NL SEOJI DB는 국내 출판물만 보유)
// ISBN13: 978-89-... 또는 979-11-...
// ISBN10: 89-... (구포맷, 카카오가 ISBN13 없이 반환하는 경우)
function isKoreanIsbn(isbn) {
  const s = String(isbn).trim();
  if (s.length === 13) return /^(97889|97911)/.test(s);
  if (s.length === 10) return /^89/.test(s);
  return false;
}

// Google Books API — NL에서 쪽수를 못 얻었을 때만 호출, ISBN 검증 필수

async function getGoogleCache(isbn13) {
  try {
    const snap = await getDoc(doc(db, 'books', isbn13));
    return snap.exists() ? snap.data().google ?? null : null;
  } catch { return null; }
}

async function saveGoogleCache(isbn13, status, pageCount) {
  try {
    await setDoc(doc(db, 'books', isbn13), {
      google: { status, pageCount: pageCount || 0, checked_at: new Date().toISOString() },
    }, { merge: true });
  } catch {}
}

// existingGoogleCache: getCachedBook() 결과가 이미 있으면 전달해 Firestore 이중 조회 방지
async function fetchGoogleBooksPageCount(isbn13, existingGoogleCache) {
  if (!ENABLE_GOOGLE_BOOKS || googleBooksBlocked) return null;
  if (!GOOGLE_BOOKS_API_KEY) return null;

  const gc = existingGoogleCache !== undefined
    ? existingGoogleCache
    : await getGoogleCache(isbn13);

  if (gc) {
    if (gc.status === 'found') return gc.pageCount > 0 ? gc.pageCount : null;
    if (gc.status === 'not_found') {
      const expired = new Date(gc.checked_at) < new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      if (!expired) return null;
    }
  }

  try {
    const url = `${GOOGLE_BOOKS_URL}?q=isbn:${isbn13}&printType=books&maxResults=1&key=${GOOGLE_BOOKS_API_KEY}`;
    const res = await fetch(url);
    if (res.status === 429) { googleBooksBlocked = true; return null; }
    if (!res.ok) return null;

    const data = await res.json();
    const info = data.items?.[0]?.volumeInfo;
    if (!info) { saveGoogleCache(isbn13, 'not_found', 0); return null; }

    const identifiers = info.industryIdentifiers ?? [];
    if (!identifiers.some(id => id.identifier === isbn13)) {
      if (__DEV__) console.log('[Google Books] ISBN mismatch — discarded', isbn13, identifiers);
      return null;
    }

    if (__DEV__) console.log('[Google Books]', isbn13, 'categories:', info.categories, 'language:', info.language);

    const pageCount = info.pageCount;
    if (!pageCount) { saveGoogleCache(isbn13, 'not_found', 0); return null; }

    saveGoogleCache(isbn13, 'found', pageCount);
    return pageCount;
  } catch {
    return null;
  }
}

// 국립중앙도서관 ISBN 서지정보 API (seoji) — PAGE·KDC·책소개 제공
async function fetchNLBookInfo(isbn) {
  const devNull = (skip_reason, extra = {}) =>
    __DEV__ ? { totalPages: 0, category: '', description: '', _nlDebug: { totalCount: null, ea_add_code: null, ea_add_code_mapped: null, ebook_yn: null, skip_reason, ...extra } } : null;

  if (!NL_API_KEY) return devNull('no_api_key');
  try {
    const params = new URLSearchParams({
      cert_key: NL_API_KEY,
      result_style: 'json',
      page_no: '1',
      page_size: '5',
      isbn,
    });
    const response = await fetch(`${NL_BASE_URL}?${params}`);
    if (!response.ok) return devNull('api_error_' + response.status);
    const data = await response.json();
    if (!data.docs?.length) return devNull('no_record', { totalCount: data.TOTAL_COUNT });

    // 1. 원본 필드 로그 (디버깅용)
    if (__DEV__) {
      data.docs.forEach((d, i) => {
        console.log(`[NL raw #${i}]`, {
          EA_ISBN: d.EA_ISBN, SET_ISBN: d.SET_ISBN,
          EA_ADD_CODE: d.EA_ADD_CODE, SET_ADD_CODE: d.SET_ADD_CODE,
          TITLE: d.TITLE, FORM: d.FORM,
          EBOOK_YN: d.EBOOK_YN, DEPOSIT_YN: d.DEPOSIT_YN,
        });
      });
    }

    // 2. ISBN 정규화 헬퍼 — 숫자 이외 문자 제거
    const normalizeIsbn = s => String(s || '').replace(/[^0-9]/g, '');
    const normTarget = normalizeIsbn(isbn);

    // 3. 매칭: EA_ISBN 일치 우선, 없으면 SET_ISBN으로 폴백
    const scored = data.docs.map(d => {
      const eaNorm = normalizeIsbn(d.EA_ISBN);
      const setNorm = normalizeIsbn(d.SET_ISBN);
      if (eaNorm && eaNorm === normTarget) return { d, matchType: 'ea_isbn' };
      if (!d.EA_ISBN?.trim() && setNorm && setNorm === normTarget) return { d, matchType: 'set_isbn' };
      return null;
    }).filter(Boolean);

    if (!scored.length) return devNull('no_exact_isbn_match', { totalCount: data.TOTAL_COUNT });

    // EBOOK_YN='N' 우선, 같으면 UPDATE_DATE 최신 순
    scored.sort((a, b) => {
      const ebookDiff = (a.d.EBOOK_YN === 'N' ? 0 : 1) - (b.d.EBOOK_YN === 'N' ? 0 : 1);
      if (ebookDiff !== 0) return ebookDiff;
      return String(b.d.UPDATE_DATE || '').localeCompare(String(a.d.UPDATE_DATE || ''));
    });
    const { d: item, matchType } = scored[0];

    // PAGE: "352" 또는 "352 p." 형태 → 숫자만 추출
    const pageMatch = String(item.PAGE || '').match(/(\d+)/);
    const totalPages = pageMatch ? parseInt(pageMatch[1], 10) : 0;

    // 4. 분류 코드: EA_ADD_CODE 우선, 없으면 SET_ADD_CODE
    const addCode = item.EA_ADD_CODE?.trim() || item.SET_ADD_CODE?.trim() || '';
    const rawCategory = mapEaAddCodeToCategory(addCode);
    const category = rawCategory ?? '';

    const description = cleanBookText(item.BOOK_INTRODUCTION || item.BOOK_SUMMARY || '');

    return {
      totalPages,
      category,
      description,
      ...(__DEV__ && { _nlDebug: { totalCount: data.TOTAL_COUNT, ea_add_code: item.EA_ADD_CODE, set_add_code: item.SET_ADD_CODE, add_code_used: addCode, ea_add_code_mapped: rawCategory, ebook_yn: item.EBOOK_YN, nl_match_type: matchType, skip_reason: null } }),
    };
  } catch (e) {
    return devNull('exception', { error: e?.message });
  }
}

// ─── Firestore 캐시 (books/{isbn}) ──────────────────────────────────────────

async function getCachedBook(isbn) {
  try {
    const snap = await getDoc(doc(db, 'books', isbn));
    return snap.exists() ? snap.data() : null;
  } catch {
    return null;
  }
}

async function cacheBook(book) {
  try {
    const data = {
      title: book.title,
      author: book.author,
      coverUrl: book.cover || book.coverImage || null,
      publisher: book.publisher || null,
      pubDate: book.pubDate || null,
      description: book.description || '',
      totalPages: book.totalPages || 0,
      category: book.category || '',
      cachedAt: serverTimestamp(),
    };
    if (book.pages_source) data.pages_source = book.pages_source;
    await setDoc(doc(db, 'books', book.isbn), data);
  } catch {}
}

// ─── 공개 API ───────────────────────────────────────────────────────────────

const QUERY_TYPE_MAP = { Title: 'title', Author: 'person', Publisher: 'publisher' };

// 제목에 이 단어가 포함되면 검색 결과에서 제외
const EXCLUDED_TITLE_KEYWORDS = ['코믹스', '웹툰', '학습만화', '그림동화', '세트', '전집'];

function isExcludedKakaoDoc(doc) {
  const title = doc.title || '';
  return EXCLUDED_TITLE_KEYWORDS.some(k => title.includes(k));
}

export async function searchBooks(query, queryType = 'Keyword', maxResults = 20) {
  const target = QUERY_TYPE_MAP[queryType] || null;
  // 필터링 후 maxResults개를 채우기 위해 여유분 요청
  const data = await kakaoRequest(query, target, Math.min(maxResults * 2, 50));
  return (data.documents || [])
    .filter(doc => !isExcludedKakaoDoc(doc))
    .slice(0, maxResults)
    .map(mapKakaoDoc);
}

export async function fetchBookDetail(isbn) {
  if (!isbn) return null;

  // 1. 캐시 확인
  const cached = await getCachedBook(isbn);
  if (cached) {
    let totalPages = cached.totalPages || 0;
    if (!totalPages) {
      // 캐시에 쪽수 없음 → Google Books 시도 (google 캐시 필드 전달해 이중 조회 방지)
      const googlePages = await fetchGoogleBooksPageCount(isbn, cached.google ?? null);
      if (googlePages) {
        totalPages = googlePages;
        setDoc(doc(db, 'books', isbn), { totalPages, pages_source: 'google' }, { merge: true }).catch(() => {});
      }
    }
    return {
      title: cleanBookText(cached.title),
      author: cleanBookText(cached.author),
      cover: cached.coverUrl,
      coverImage: cached.coverUrl,
      isbn,
      publisher: cleanBookText(cached.publisher || ''),
      pubDate: cached.pubDate || '',
      description: cleanBookText(cached.description || ''),
      subTitle: '',
      categoryName: cached.category || '',
      subInfo: { itemPage: totalPages },
    };
  }

  // 2. Kakao + 보조정보(한국 ISBN→NL 우선, 없으면 Google Books 폴백 / 외국 ISBN→Google Books)
  const isKorean = isKoreanIsbn(isbn);
  const [kakaoData, nlInfo] = await Promise.all([
    kakaoRequest(isbn, 'isbn', 1).catch(() => null),
    isKorean ? fetchNLBookInfo(isbn) : null,
  ]);

  const kakaoBook = kakaoData?.documents?.[0]
    ? mapKakaoDoc(kakaoData.documents[0])
    : { title: '', author: '', cover: null, coverImage: null, isbn, publisher: '', pubDate: '' };

  const nlPages = nlInfo?.totalPages || 0;
  const category = nlInfo?.category || '';
  const description = nlInfo?.description || kakaoBook.description || '';

  // NL에서 쪽수가 없을 때(한국 ISBN) 또는 NL을 호출하지 않은 책(외국 ISBN)도 쪽수가 없으면 Google Books 호출
  let totalPages = nlPages;
  let pages_source = null;
  if (!totalPages) {
    const googlePages = await fetchGoogleBooksPageCount(isbn);
    if (googlePages) {
      totalPages = googlePages;
      pages_source = 'google';
    }
  }

  if (__DEV__ && !category) {
    const nlDebug = nlInfo?._nlDebug;
    console.log('[카테고리 없음]', {
      kakao_isbn_raw: kakaoData?.documents?.[0]?.isbn ?? '(카카오 결과 없음)',
      isbn13: isbn,
      is_korean_isbn: isKorean,
      nl_total_count: nlDebug?.totalCount ?? (isKorean ? '(NL 호출했으나 _nlDebug 없음)' : '(NL 미호출-외국ISBN)'),
      nl_skip_reason: nlDebug?.skip_reason ?? (isKorean ? null : 'not_korean_isbn'),
      ea_add_code: nlDebug?.ea_add_code ?? null,
      set_add_code: nlDebug?.set_add_code ?? null,
      ebook_yn: nlDebug?.ebook_yn ?? null,
      category_result: category || '(없음)',
    });
  }

  const book = {
    ...kakaoBook,
    description,
    subTitle: '',
    categoryName: category,
    subInfo: { itemPage: totalPages },
  };

  // 3. 백그라운드 캐시 저장 (await 없이)
  cacheBook({ ...kakaoBook, description, totalPages, category, ...(pages_source && { pages_source }) });

  return book;
}

// 카카오·NL API 모두 베스트셀러/신간 미지원 → 빈 배열
export async function fetchBestsellers() { return []; }
export async function fetchBestsellersByPeriod() { return []; }
export async function fetchNewBooks() { return []; }
