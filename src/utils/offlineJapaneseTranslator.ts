import * as wanakana from 'wanakana';
import { KaraokeWord } from '../types/karaoke';

// Comprehensive dictionary for frequent lyric Kanji words, compounds, and readings
// Format: [Kanji/Standard, Hiragana/Furigana, Romaji]
const LYRIC_DICTIONARY_ENTRIES: Array<[string, string, string]> = [
  // Pronouns & People
  ['私', 'わたし', 'watashi'],
  ['僕', 'ぼく', 'boku'],
  ['俺', 'おれ', 'ore'],
  ['君', 'きみ', 'kimi'],
  ['あなた', 'あなた', 'anata'],
  ['貴方', 'あなた', 'anata'],
  ['誰', 'だれ', 'dare'],
  ['人', 'ひと', 'hito'],
  ['二人', 'ふたり', 'futari'],
  ['一人', 'ひとり', 'hitori'],
  ['友達', 'ともだち', 'tomodachi'],
  ['仲間', 'なかま', 'nakama'],
  ['恋人', 'こいびと', 'koibito'],
  ['子供', 'こども', 'kodomo'],

  // Emotions & States of Mind
  ['夢', 'ゆめ', 'yume'],
  ['愛', 'あい', 'ai'],
  ['恋', 'こい', 'koi'],
  ['心', 'こころ', 'kokoro'],
  ['思い', 'おもい', 'omoi'],
  ['想い', 'おもい', 'omoi'],
  ['思い出', 'おもいで', 'omoide'],
  ['記憶', 'きおく', 'kioku'],
  ['願い', 'ねがい', 'negai'],
  ['希望', 'きぼう', 'kibou'],
  ['祈り', 'いのり', 'inori'],
  ['涙', 'なみだ', 'namida'],
  ['笑顔', 'えがお', 'egao'],
  ['幸せ', 'しあわせ', 'shiawase'],
  ['悲しみ', 'かなしみ', 'kanashimi'],
  ['痛み', 'いたみ', 'itami'],
  ['孤独', 'こどく', 'kodoku'],
  ['優しさ', 'やさしさ', 'yasashisa'],
  ['勇気', 'ゆうき', 'yuuki'],
  ['誇り', 'ほこり', 'hokori'],
  ['嘘', 'うそ', 'uso'],
  ['本当', 'ほんとう', 'hontou'],
  ['真実', 'しんじつ', 'shinjitsu'],
  ['秘密', 'ひみつ', 'himitsu'],
  ['約束', 'やくそく', 'yakusoku'],
  ['奇跡', 'きせき', 'kiseki'],
  ['運命', 'うんめい', 'unmei'],

  // Nature, Astronomy & Elements
  ['空', 'そら', 'sora'],
  ['青空', 'あおぞら', 'aozora'],
  ['夜空', 'よぞら', 'yozora'],
  ['星', 'ほし', 'hoshi'],
  ['月', 'つき', 'tsuki'],
  ['満月', 'まんげつ', 'mangetsu'],
  ['太陽', 'たいよう', 'taiyou'],
  ['光', 'ひかり', 'hikari'],
  ['影', 'かげ', 'kage'],
  ['闇', 'やみ', 'yami'],
  ['暗闇', 'くらやみ', 'kurayami'],
  ['風', 'かぜ', 'kaze'],
  ['雨', 'あめ', 'ame'],
  ['雲', 'くも', 'kumo'],
  ['虹', 'にじ', 'niji'],
  ['雪', 'ゆき', 'yuki'],
  ['海', 'うみ', 'umi'],
  ['波', 'なみ', 'nami'],
  ['川', 'かわ', 'kawa'],
  ['花', 'はな', 'hana'],
  ['桜', 'さくら', 'sakura'],
  ['木', 'き', 'ki'],
  ['森', 'もり', 'mori'],
  ['地球', 'ちきゅう', 'chikyuu'],
  ['世界', 'せかい', 'sekai'],
  ['宇宙', 'うちゅう', 'uchuu'],

  // Time & Days
  ['時', 'とき', 'toki'],
  ['時間', 'じかん', 'jikan'],
  ['永遠', 'えいえん', 'eien'],
  ['今', 'いま', 'ima'],
  ['今日', 'きょう', 'kyou'],
  ['明日', 'あした', 'ashita'],
  ['昨日', 'きのう', 'kinou'],
  ['毎日', 'まいにち', 'mainichi'],
  ['朝', 'あさ', 'asa'],
  ['昼', 'ひる', 'hiru'],
  ['夕暮れ', 'ゆうぐれ', 'yuugure'],
  ['夜', 'よる', 'yoru'],
  ['真夜中', 'まよなか', 'mayonaka'],
  ['未来', 'みらい', 'mirai'],
  ['過去', 'かこ', 'kako'],
  ['春', 'はる', 'haru'],
  ['夏', 'なつ', 'natsu'],
  ['秋', 'あき', 'aki'],
  ['冬', 'ふゆ', 'fuyu'],
  ['季節', 'きせつ', 'kisetsu'],

  // Body & Physical
  ['手', 'て', 'te'],
  ['目', 'め', 'me'],
  ['瞳', 'ひとみ', 'hitomi'],
  ['声', 'こえ', 'koe'],
  ['胸', 'むね', 'mune'],
  ['肩', 'かた', 'kata'],
  ['背中', 'せなか', 'senaka'],
  ['足', 'あし', 'ashi'],
  ['身体', 'からだ', 'karada'],
  ['体', 'からだ', 'karada'],
  ['指', 'ゆび', 'yubi'],
  ['指先', 'ゆびさき', 'yubisaki'],
  ['顔', 'かお', 'kao'],
  ['唇', 'くちびる', 'kuchibiru'],
  ['息', 'いき', 'iki'],
  ['命', 'いのち', 'inochi'],
  ['血', 'ち', 'chi'],

  // Places, Objects & Song/Music
  ['道', 'みち', 'michi'],
  ['街', 'まち', 'machi'],
  ['部屋', 'へや', 'heya'],
  ['扉', 'とびら', 'tobira'],
  ['窓', 'まど', 'mado'],
  ['手紙', 'てがみ', 'tegami'],
  ['歌', 'うた', 'uta'],
  ['音', 'おと', 'oto'],
  ['言葉', 'ことば', 'kotoba'],
  ['物語', 'ものがたり', 'monogatari'],
  ['色', 'いろ', 'iro'],
  ['景色', 'けしき', 'keshiki'],
  ['車', 'くるま', 'kuruma'],
  ['電車', 'でんしゃ', 'densha'],
  ['駅', 'えき', 'eki'],
  ['家', 'いえ', 'ie'],
  ['帰り道', 'かえりみち', 'kaerimichi'],
  ['埃', 'ほこり', 'hokori'],

  // Frequent Verbs & Verb Forms (Dictionary and Inflections)
  ['見る', 'みる', 'miru'],
  ['見て', 'みて', 'mite'],
  ['見た', 'みた', 'mita'],
  ['見つめる', 'みつめる', 'mitsumeru'],
  ['聞く', 'きく', 'kiku'],
  ['聞いて', 'きいて', 'kiite'],
  ['言う', 'いう', 'iu'],
  ['言って', 'いって', 'itte'],
  ['話す', 'はなす', 'hanasu'],
  ['歌う', 'うたう', 'utau'],
  ['歌って', 'うたって', 'utatte'],
  ['叫ぶ', 'さけぶ', 'sakebu'],
  ['歩く', 'あるく', 'aruku'],
  ['歩いて', 'あるいて', 'aruite'],
  ['走る', 'はしる', 'hashiru'],
  ['走って', 'はしって', 'hashitte'],
  ['行く', 'いく', 'iku'],
  ['行って', 'いって', 'itte'],
  ['行った', 'いった', 'itta'],
  ['来る', 'くる', 'kuru'],
  ['来て', 'きて', 'kite'],
  ['帰る', 'かえる', 'kaeru'],
  ['帰って', 'かえって', 'kaette'],
  ['逢う', 'あう', 'au'],
  ['会う', 'あう', 'au'],
  ['会いたい', 'あいたい', 'aitai'],
  ['笑う', 'わらう', 'warau'],
  ['泣く', 'なく', 'naku'],
  ['泣いて', 'ないて', 'naite'],
  ['愛する', 'あいする', 'aisuru'],
  ['愛してる', 'あいしてる', 'aishiteru'],
  ['愛した', 'あいした', 'aishita'],
  ['信じる', 'しんじる', 'shinjiru'],
  ['信じて', 'しんじて', 'shinjite'],
  ['忘れる', 'わすれる', 'wasureru'],
  ['忘れない', 'わすれない', 'wasurenai'],
  ['忘れた', 'わすれた', 'wasureta'],
  ['覚える', 'おぼえる', 'oboeru'],
  ['感じる', 'かんじる', 'kanjiru'],
  ['思う', 'おもう', 'omou'],
  ['思って', 'おもって', 'omotte'],
  ['触れる', 'ふれる', 'fureru'],
  ['抱く', 'だく', 'daku'],
  ['抱きしめる', 'だきしめる', 'dakishimeru'],
  ['抱きしめて', 'だきしめて', 'dakishimete'],
  ['繋ぐ', 'つなぐ', 'tsunagu'],
  ['繋いで', 'つないで', 'tsunaide'],
  ['握る', 'にぎる', 'nigiru'],
  ['離す', 'はなす', 'hanasu'],
  ['離れる', 'はなれる', 'hanareru'],
  ['届く', 'とどく', 'todoku'],
  ['届かない', 'とどかない', 'todokanai'],
  ['届いて', 'とどいて', 'todoite'],
  ['消える', 'きえる', 'kieru'],
  ['消えて', 'きえて', 'kiete'],
  ['咲く', 'さく', 'saku'],
  ['咲いて', 'さいて', 'saite'],
  ['咲いた', 'さいた', 'saita'],
  ['散る', 'ちる', 'chiru'],
  ['舞う', 'まう', 'mau'],
  ['光る', 'ひかる', 'hikaru'],
  ['輝く', 'かがやく', 'kagayaku'],
  ['照らす', 'てらす', 'terasu'],
  ['響く', 'ひびく', 'hibiku'],
  ['響いて', 'ひびいて', 'hibiite'],
  ['溢れる', 'あふれる', 'afureru'],
  ['溢れて', 'あふれて', 'afurete'],
  ['零れる', 'こぼれる', 'koboreru'],
  ['流れる', 'ながれる', 'nagareru'],
  ['流す', 'ながす', 'nagasu'],
  ['渡る', 'わたる', 'wataru'],
  ['超える', 'こえる', 'koeru'],
  ['落ちる', 'おちる', 'ochiru'],
  ['眠る', 'ねむる', 'nemuru'],
  ['目覚める', 'めざめる', 'mezameru'],
  ['起きる', 'おきる', 'okiru'],
  ['生きる', 'いきる', 'ikiru'],
  ['生きて', 'いきて', 'ikite'],
  ['死ぬ', 'しぬ', 'shinu'],
  ['守る', 'まもる', 'mamoru'],
  ['守って', 'まもって', 'mamotte'],
  ['壊す', 'こわす', 'kowasu'],
  ['壊れる', 'こわれる', 'kowareru'],
  ['救う', 'すくう', 'sukuu'],
  ['探す', 'さがす', 'sagasu'],
  ['見つける', 'みつける', 'mitsukeru'],
  ['払う', 'はらう', 'harau'],
  ['取り', 'とり', 'tori'],
  ['古びた', 'ふるびた', 'furubita'],
  ['痛む', 'いたむ', 'itamu'],
  ['痛い', 'いたい', 'itai'],

  // Adjectives & Adverbs
  ['強い', 'つよい', 'tsuyoi'],
  ['弱い', 'よわい', 'yowai'],
  ['高い', 'たかい', 'takai'],
  ['深い', 'ふかい', 'fukai'],
  ['遠い', 'とおい', 'tooi'],
  ['近い', 'ちかい', 'chikai'],
  ['広い', 'ひろい', 'hiroi'],
  ['狭い', 'せまい', 'semai'],
  ['暗い', 'くらい', 'kurai'],
  ['明るい', 'あかるい', 'akarui'],
  ['青い', 'あおい', 'aoi'],
  ['赤い', 'あかい', 'akai'],
  ['白い', 'しろい', 'shiroi'],
  ['黒い', 'くろい', 'kuroi'],
  ['優しい', 'やさしい', 'yasashii'],
  ['寂しい', 'さびしい', 'sabishii'],
  ['悲しい', 'かなしい', 'kanashii'],
  ['嬉しい', 'うれしい', 'ureshii'],
  ['美しい', 'うつくしい', 'utsukushii'],
  ['新しい', 'あたらしい', 'atarashii'],
  ['古い', 'ふるい', 'furui'],
  ['温かい', 'あたたかい', 'atatakai'],
  ['冷たい', 'つめたい', 'tsumetai'],
  ['ずっと', 'ずっと', 'zutto'],
  ['いつも', 'いつも', 'itsumo'],
  ['まだ', 'まだ', 'mada'],
  ['もう', 'もう', 'mou'],
  ['今だに', 'いまだに', 'imadani'],
  ['未だに', 'いまだに', 'imadani'],
  ['きっと', 'きっと', 'kitto'],
  ['もっと', 'もっと', 'motto'],
  ['そして', 'そして', 'soshite'],
  ['だけど', 'だけど', 'dakedo'],
  ['でも', 'でも', 'demo'],
  ['さよなら', 'さよなら', 'sayonara'],
  ['さようなら', 'さようなら', 'sayounara'],
  ['一人ぼっち', 'ひとりぼっち', 'hitoribocchi'],
  ['思いきり', 'おもいきり', 'omoikiri'],
  ['思い切り', 'おもいきり', 'omoikiri'],
  ['淋しい', 'さみしい', 'samishii'],
  ['恋愛', 'れんあい', 'renai'],
  ['鍵', 'かぎ', 'kagi'],
  ['破って', 'やぶって', 'yabutte'],
  ['捨てて', 'すてて', 'sutete'],
  ['抱かれた', 'だかれた', 'dakareta'],
  ['初めて', 'はじめて', 'hajimete'],
  ['返す', 'かえす', 'kaesu'],
  ['青春', 'せいしゅん', 'seishun'],
  ['知らなかった', 'しらなかった', 'shiranakatta'],
  ['二度と', 'にどと', 'nidoto'],
  ['二度', 'にど', 'nido'],
  ['優しく', 'やさしく', 'yasashiku'],
  ['砕け散った', 'くだけちった', 'kudakechitta'],
  ['疲れきった', 'つかれきった', 'tsukarekitta'],
  ['見たくない', 'みたくない', 'mitakunai'],
  ['読んで', 'よんで', 'yonde'],
  ['長い', 'ながい', 'nagai'],
  ['最後', 'さいご', 'saigo'],
  ['つけて', 'つけて', 'tsukete'],
  ['好き', 'すき', 'suki'],
  ['大好き', 'だいすき', 'daisuki'],
  ['気持ち', 'きもち', 'kimochi'],
  ['元気', 'げんき', 'genki'],
  ['本当に', 'ほんとうに', 'hontouni'],
  ['誰か', 'だれか', 'dareka'],
  ['何か', 'なにか', 'nanika'],
  ['何も', 'なにも', 'nanimo'],
  ['ありがとう', 'ありがとう', 'arigatou'],
  ['ごめんね', 'ごめんね', 'gomenne'],

  // Grammar particles, adverbs & auxiliaries
  ['物', 'もの', 'mono'],
  ['こと', 'こと', 'koto'],
  ['どれほど', 'どれほど', 'dorehodo'],
  ['よかった', 'よかった', 'yokatta'],
  ['でしょう', 'でしょう', 'deshou'],
  ['ならば', 'ならば', 'naraba'],
  ['ように', 'ように', 'youni'],
  ['みる', 'みる', 'miru'],
  ['どこ', 'どこ', 'doko'],
  ['いつ', 'いつ', 'itsu'],
  ['なぜ', 'なぜ', 'naze'],
  ['どうして', 'どうして', 'doushite'],
  ['これ', 'これ', 'kore'],
  ['それ', 'それ', 'sore'],
  ['あれ', 'あれ', 'are'],
  ['すべて', 'すべて', 'subete'],
  ['ぜんぶ', 'ぜんぶ', 'zenbu'],
  ['少し', 'すこし', 'sukoshi'],
  ['すこし', 'すこし', 'sukoshi'],
  ['とても', 'とても', 'totemo'],
  ['だから', 'だから', 'dakara'],
  ['けれど', 'けれど', 'keredo'],
  ['だった', 'だった', 'datta'],
  ['でした', 'でした', 'deshita'],
  ['ます', 'ます', 'masu'],
  ['ました', 'ました', 'mashita'],
  ['ません', 'ません', 'masen'],
  ['たい', 'たい', 'tai'],
  ['ない', 'ない', 'nai'],
  ['ている', 'ている', 'teiru'],
  ['てる', 'てる', 'teru'],
  ['ていた', 'ていた', 'teita'],
  ['知り', 'しり', 'shiri'],
  ['知る', 'しる', 'shiru'],
  ['知って', 'しって', 'shitte'],
  ['知った', 'しった', 'shitta'],
  ['知らない', 'しらない', 'shiranai'],
  ['帰り', 'かえり', 'kaeri'],
  ['取る', 'とる', 'toru'],
  ['昏い', 'くらい', 'kurai'],
  ['今夜', 'こんや', 'konya'],
  ['初恋', 'はつこい', 'hatsukoi'],
  ['星空', 'ほしぞら', 'hoshizora'],
  ['無傷', 'むきず', 'mukizu'],
  ['雨音', 'あまおと', 'amaoto'],
  ['心音', 'しんおん', 'shinon'],
  ['夜明け', 'よあけ', 'yoake'],
  ['朝焼け', 'あさやけ', 'asayake'],
  ['夕焼け', 'ゆうやけ', 'yuuyake'],
  ['大切', 'たいせつ', 'taisetsu'],
  ['最初', 'さいしょ', 'saisho'],
  ['一生', 'いっしょう', 'isshou'],
  ['一度', 'いちど', 'ichido'],
  ['本気', 'ほんき', 'honki'],
  ['天気', 'てんき', 'tenki'],
  ['空気', 'くうき', 'kuuki'],
  ['瞬間', 'しゅんかん', 'shunkan'],
  ['感情', 'かんじょう', 'kanjou'],
  ['表情', 'ひょうじょう', 'hyoujou'],
  ['現実', 'げんじつ', 'genjitsu'],
  ['普通', 'ふつう', 'futsuu'],
  ['特別', 'とくべつ', 'tokubetsu'],
  ['絶対', 'ぜったい', 'zettai'],
  ['全部', 'ぜんぶ', 'zenbu'],
  ['一番', 'いちばん', 'ichiban'],
  ['大好き', 'だいすき', 'daisuki'],
  ['大丈夫', 'だいじょうぶ', 'daijoubu'],
];

// Build index maps for instant O(1) lookup
const KANJI_MAP = new Map<string, { furigana: string; romaji: string }>();
const ROMAJI_MAP = new Map<string, { kanji: string; furigana: string }>();

// Populate dictionary maps
LYRIC_DICTIONARY_ENTRIES.forEach(([kanji, furigana, romaji]) => {
  KANJI_MAP.set(kanji, { furigana, romaji });
  // Map both standard and lowercase Romaji keys
  const rKey = romaji.toLowerCase().replace(/[^a-z]/g, '');
  if (!ROMAJI_MAP.has(rKey)) {
    ROMAJI_MAP.set(rKey, { kanji, furigana });
  }
});

// Explicit lyric transliteration variations
ROMAJI_MAP.set('furoubita', { kanji: '古びた', furigana: 'ふるびた' });
ROMAJI_MAP.set('dorehodo', { kanji: 'どれほど', furigana: 'どれほど' });
ROMAJI_MAP.set('yokatta', { kanji: 'よかった', furigana: 'よかった' });
ROMAJI_MAP.set('deshou', { kanji: 'でしょう', furigana: 'でしょう' });
ROMAJI_MAP.set('naraba', { kanji: 'ならば', furigana: 'ならば' });
ROMAJI_MAP.set('youni', { kanji: 'ように', furigana: 'ように' });
ROMAJI_MAP.set('you', { kanji: 'よう', furigana: 'よう' });
ROMAJI_MAP.set('miru', { kanji: 'みる', furigana: 'みる' });
ROMAJI_MAP.set('koto', { kanji: 'こと', furigana: 'こと' });
ROMAJI_MAP.set('mono', { kanji: '物', furigana: 'もの' });

// Frequent single Kanji phonetic database for fallback on Kanji characters
const SINGLE_KANJI_MAP: Record<string, { furigana: string; romaji: string }> = {
  夢: { furigana: 'ゆめ', romaji: 'yume' },
  愛: { furigana: 'あい', romaji: 'ai' },
  恋: { furigana: 'こい', romaji: 'koi' },
  心: { furigana: 'こころ', romaji: 'kokoro' },
  空: { furigana: 'そら', romaji: 'sora' },
  星: { furigana: 'ほし', romaji: 'hoshi' },
  月: { furigana: 'つき', romaji: 'tsuki' },
  日: { furigana: 'ひ', romaji: 'hi' },
  光: { furigana: 'ひかり', romaji: 'hikari' },
  影: { furigana: 'かげ', romaji: 'kage' },
  風: { furigana: 'かぜ', romaji: 'kaze' },
  雨: { furigana: 'あめ', romaji: 'ame' },
  雪: { furigana: 'ゆき', romaji: 'yuki' },
  花: { furigana: 'はな', romaji: 'hana' },
  海: { furigana: 'うみ', romaji: 'umi' },
  波: { furigana: 'なみ', romaji: 'nami' },
  道: { furigana: 'みち', romaji: 'michi' },
  街: { furigana: 'まち', romaji: 'machi' },
  時: { furigana: 'とき', romaji: 'toki' },
  夜: { furigana: 'よる', romaji: 'yoru' },
  朝: { furigana: 'あさ', romaji: 'asa' },
  今: { furigana: 'いま', romaji: 'ima' },
  手: { furigana: 'て', romaji: 'te' },
  目: { furigana: 'め', romaji: 'me' },
  声: { furigana: 'こえ', romaji: 'koe' },
  胸: { furigana: 'むね', romaji: 'mune' },
  涙: { furigana: 'なみだ', romaji: 'namida' },
  歌: { furigana: 'うた', romaji: 'uta' },
  音: { furigana: 'おと', romaji: 'oto' },
  君: { furigana: 'きみ', romaji: 'kimi' },
  僕: { furigana: 'ぼく', romaji: 'boku' },
  俺: { furigana: 'おれ', romaji: 'ore' },
  人: { furigana: 'ひと', romaji: 'hito' },
  誰: { furigana: 'だれ', romaji: 'dare' },
  命: { furigana: 'いのち', romaji: 'inochi' },
  息: { furigana: 'いき', romaji: 'iki' },
  嘘: { furigana: 'うそ', romaji: 'uso' },
  色: { furigana: 'いろ', romaji: 'iro' },
  白: { furigana: 'しろ', romaji: 'shiro' },
  黒: { furigana: 'くろ', romaji: 'kuro' },
  青: { furigana: 'あお', romaji: 'ao' },
  赤: { furigana: 'あか', romaji: 'aka' },
  埃: { furigana: 'ほこり', romaji: 'hokori' },
  物: { furigana: 'もの', romaji: 'mono' },
  帰: { furigana: 'かえ', romaji: 'kae' },
  払: { furigana: 'はら', romaji: 'hara' },
  取: { furigana: 'と', romaji: 'to' },
  忘: { furigana: 'わす', romaji: 'wasu' },
  古: { furigana: 'ふる', romaji: 'furu' },
  知: { furigana: 'し', romaji: 'shi' },
  昏: { furigana: 'くら', romaji: 'kura' },
  無: { furigana: 'む', romaji: 'mu' },
  傷: { furigana: 'きず', romaji: 'kizu' },
  初: { furigana: 'はつ', romaji: 'hatsu' },
  新: { furigana: 'あたら', romaji: 'atara' },
  明: { furigana: 'あか', romaji: 'aka' },
  美: { furigana: 'うつく', romaji: 'utsuku' },
  優: { furigana: 'やさ', romaji: 'yasa' },
  悲: { furigana: 'かな', romaji: 'kana' },
  嬉: { furigana: 'うれ', romaji: 'ure' },
  寂: { furigana: 'さび', romaji: 'sabi' },
  淋: { furigana: 'さみ', romaji: 'sami' },
  痛: { furigana: 'いた', romaji: 'ita' },
  強: { furigana: 'つよ', romaji: 'tsuyo' },
  弱: { furigana: 'よわ', romaji: 'yowa' },
  高: { furigana: 'たか', romaji: 'taka' },
  深: { furigana: 'ふか', romaji: 'fuka' },
  遠: { furigana: 'とお', romaji: 'too' },
  近: { furigana: 'ちか', romaji: 'chika' },
  広: { furigana: 'ひろ', romaji: 'hiro' },
  長: { furigana: 'なが', romaji: 'naga' },
  大: { furigana: 'おお', romaji: 'oo' },
  小: { furigana: 'ちい', romaji: 'chii' },
  本: { furigana: 'ほん', romaji: 'hon' },
  当: { furigana: 'とう', romaji: 'tou' },
  全: { furigana: 'ぜん', romaji: 'zen' },
  部: { furigana: 'ぶ', romaji: 'bu' },
  最: { furigana: 'さい', romaji: 'sai' },
  後: { furigana: 'あと', romaji: 'ato' },
  前: { furigana: 'まえ', romaji: 'mae' },
  中: { furigana: 'なか', romaji: 'naka' },
  上: { furigana: 'うえ', romaji: 'ue' },
  下: { furigana: 'した', romaji: 'shita' },
  一: { furigana: 'いち', romaji: 'ichi' },
  二: { furigana: 'に', romaji: 'ni' },
  三: { furigana: 'さん', romaji: 'san' },
  気: { furigana: 'き', romaji: 'ki' },
  持: { furigana: 'も', romaji: 'mo' },
  元: { furigana: 'げん', romaji: 'gen' },
  天: { furigana: 'てん', romaji: 'ten' },
  瞬: { furigana: 'しゅん', romaji: 'shun' },
  間: { furigana: 'あいだ', romaji: 'aida' },
  感: { furigana: 'かん', romaji: 'kan' },
  情: { furigana: 'じょう', romaji: 'jou' },
  生: { furigana: 'い', romaji: 'i' },
  死: { furigana: 'し', romaji: 'shi' },
  見: { furigana: 'み', romaji: 'mi' },
  聞: { furigana: 'き', romaji: 'ki' },
  言: { furigana: 'い', romaji: 'i' },
  話: { furigana: 'はな', romaji: 'hana' },
  思: { furigana: 'おも', romaji: 'omo' },
  想: { furigana: 'おも', romaji: 'omo' },
  願: { furigana: 'ねが', romaji: 'nega' },
  祈: { furigana: 'いの', romaji: 'ino' },
  笑: { furigana: 'わら', romaji: 'wara' },
  泣: { furigana: 'な', romaji: 'na' },
  叫: { furigana: 'さけ', romaji: 'sake' },
  歩: { furigana: 'ある', romaji: 'aru' },
  走: { furigana: 'はし', romaji: 'hashi' },
  行: { furigana: 'い', romaji: 'i' },
  来: { furigana: 'く', romaji: 'ku' },
  出: { furigana: 'で', romaji: 'de' },
  届: { furigana: 'とど', romaji: 'todo' },
  離: { furigana: 'はな', romaji: 'hana' },
  握: { furigana: 'にぎ', romaji: 'nigi' },
  繋: { furigana: 'つな', romaji: 'tsuna' },
  抱: { furigana: 'だ', romaji: 'da' },
  触: { furigana: 'ふ', romaji: 'fu' },
  砕: { furigana: 'くだ', romaji: 'kuda' },
  散: { furigana: 'ち', romaji: 'chi' },
  疲: { furigana: 'つか', romaji: 'tsuka' },
  返: { furigana: 'かえ', romaji: 'kae' },
  捨: { furigana: 'す', romaji: 'su' },
  破: { furigana: 'やぶ', romaji: 'yabu' },
  読: { furigana: 'よ', romaji: 'yo' },
  輝: { furigana: 'かがや', romaji: 'kagaya' },
  照: { furigana: 'て', romaji: 'te' },
  響: { furigana: 'ひび', romaji: 'hibi' },
  溢: { furigana: 'あふ', romaji: 'afu' },
  零: { furigana: 'こぼ', romaji: 'kobo' },
  流: { furigana: 'なが', romaji: 'naga' },
  渡: { furigana: 'わた', romaji: 'wata' },
  超: { furigana: 'こ', romaji: 'ko' },
  落: { furigana: 'お', romaji: 'o' },
  眠: { furigana: 'ねむ', romaji: 'nemu' },
  覚: { furigana: 'おぼ', romaji: 'obo' },
  起: { furigana: 'お', romaji: 'o' },
  守: { furigana: 'まも', romaji: 'mamo' },
  壊: { furigana: 'こわ', romaji: 'kowa' },
  救: { furigana: 'すく', romaji: 'suku' },
  探: { furigana: 'さが', romaji: 'saga' },
  待: { furigana: 'ま', romaji: 'ma' },
  切: { furigana: 'き', romaji: 'ki' },
  開: { furigana: 'ひら', romaji: 'hira' },
  止: { furigana: 'と', romaji: 'to' },
  飛: { furigana: 'と', romaji: 'to' },
  好: { furigana: 'す', romaji: 'su' },
  顔: { furigana: 'かお', romaji: 'kao' },
  春: { furigana: 'はる', romaji: 'haru' },
  夏: { furigana: 'なつ', romaji: 'natsu' },
  秋: { furigana: 'あき', romaji: 'aki' },
  冬: { furigana: 'ふゆ', romaji: 'fuyu' },
  世: { furigana: 'せ', romaji: 'se' },
  界: { furigana: 'かい', romaji: 'kai' },
  友: { furigana: 'とも', romaji: 'tomo' },
  神: { furigana: 'かみ', romaji: 'kami' },
  名: { furigana: 'な', romaji: 'na' },
};

// Japanese Word Segmentation Lexicon
const PARTICLES_1_CHAR = new Set([
  'は', 'が', 'を', 'に', 'へ', 'で', 'と', 'の', 'も', 'や', 'ね', 'よ', 'か', 'わ', 'ぞ', 'さ', 'な'
]);

const PARTICLES_MULTI_CHAR = new Set([
  'ならば', 'ように', 'から', 'まで', 'より', 'だけ', 'ほど', 'でも', 'けど', 'けれど', 'だけど', 'だから',
  'のに', 'って', 'とは', 'には', 'では', 'へと', 'かも', 'かな'
]);

const COMMON_AUXILIARIES = new Set([
  'でしょう', 'でした', 'ません', 'ました', 'ですね', 'ですよ', 'だろう', 'だった', 'ている', 'ていた',
  'ておく', 'てみる', 'ていく', 'てくる', 'ちゃう', 'ちゃった', 'てる', 'ない', 'たい', 'たくない'
]);

const STANDALONE_KANJI = new Set([
  '夢', '物', '埃', '心', '愛', '恋', '空', '星', '月', '日', '光', '影', '風', '雨', '雪', '花', '海',
  '波', '手', '目', '声', '胸', '涙', '歌', '音', '君', '僕', '俺', '人', '誰', '道', '街', '時', '夜',
  '朝', '今', '色', '白', '黒', '青', '赤', '嘘', '息', '命', '血'
]);

// Build set of all known segmentable words
const SEGMENT_DICTIONARY_SET = new Set<string>();
LYRIC_DICTIONARY_ENTRIES.forEach(([kanji]) => {
  SEGMENT_DICTIONARY_SET.add(kanji);
});
[
  'あなた', 'わたし', 'ぼく', 'きみ', 'おれ', 'だれ', 'どれほど', 'どれだけ', 'よかった', 'どうして',
  'なぜ', 'どこ', 'いつ', 'なに', 'なん', 'すべて', 'ぜんぶ', 'いつも', 'ずっと', 'もっと', 'きっと',
  'すこし', 'とても', 'そう', 'こう', 'どう', 'みたい', 'らしい', 'はず', 'わけ', 'とき', 'こと', 'もの',
  'ひと', 'いまだに', '未だに', '忘れた', '古びた', '思い出', '取り', '帰る', '払う', 'みる'
].forEach((w) => SEGMENT_DICTIONARY_SET.add(w));

/**
 * Segments an unspaced Japanese text chunk into common Japanese words.
 * Uses dynamic programming lattice search with dictionary vocabulary and grammatical particle scoring.
 */
function segmentSingleJapaneseChunk(chunk: string): string[] {
  const clean = chunk.trim();
  if (!clean) return [];

  // If already purely latin/romaji, numbers, or symbols, return as single token
  if (!/[\u3040-\u30ff\u4e00-\u9faf]/.test(clean)) {
    return [clean];
  }

  const n = clean.length;
  // dp[i] holds { score: max score to segment prefix of length i, prev: previous index }
  const dp: Array<{ score: number; prev: number } | undefined> = new Array(n + 1);
  dp[0] = { score: 0, prev: 0 };

  for (let i = 0; i < n; i++) {
    const cur = dp[i];
    if (!cur) continue;

    // Explore candidates starting at i with lengths 1..8
    const maxLen = Math.min(8, n - i);
    for (let len = 1; len <= maxLen; len++) {
      const candidate = clean.slice(i, i + len);
      let score = -100;

      if (SEGMENT_DICTIONARY_SET.has(candidate)) {
        // Multi-char dictionary words must score strictly higher than sum of 1-char splits (150 * len)
        score = candidate.length === 1 ? 150 : 120 + candidate.length * 170;
      } else if (PARTICLES_MULTI_CHAR.has(candidate)) {
        score = 115 + candidate.length * 165;
      } else if (COMMON_AUXILIARIES.has(candidate)) {
        score = 115 + candidate.length * 165;
      } else if (candidate.length === 1) {
        if (PARTICLES_1_CHAR.has(candidate)) {
          score = 85;
        } else if (STANDALONE_KANJI.has(candidate)) {
          score = 75;
        } else if (/[\u4e00-\u9faf]/.test(candidate)) {
          score = 15;
        } else if (/[\u30a0-\u30ff]/.test(candidate)) {
          score = 5;
        } else {
          // single hiragana non-particle
          score = -35;
        }
      } else {
        const isAllKatakana = /^[\u30a0-\u30ff]+$/.test(candidate);
        const isAllKanji = /^[\u4e00-\u9faf]+$/.test(candidate);
        const isKanjiPlusKana = /^[\u4e00-\u9faf]+[\u3040-\u309f]+$/.test(candidate);

        if (isAllKatakana) {
          score = -10 + candidate.length * 35;
        } else if (isAllKanji) {
          // Keep 2-4 Kanji compound words intact rather than splitting into isolated single kanji
          score = candidate.length <= 4 ? candidate.length * 160 : -10 + candidate.length * 35;
        } else if (isKanjiPlusKana) {
          score = 20 + candidate.length * 18;
        } else {
          score = 5;
        }
      }

      const totalScore = cur.score + score;
      if (dp[i + len] === undefined || totalScore > dp[i + len]!.score) {
        dp[i + len] = { score: totalScore, prev: i };
      }
    }
  }

  // Backtrack to extract tokens
  let curr = n;
  const result: string[] = [];
  while (curr > 0) {
    const prev = dp[curr]?.prev ?? (curr - 1);
    result.unshift(clean.slice(prev, curr));
    curr = prev;
  }

  return result.filter(Boolean);
}

/**
 * Segments Japanese text into common Japanese words.
 * Handles existing whitespace, punctuation breaks, and unspaced Japanese sentences.
 */
export function segmentJapaneseText(text: string): string[] {
  if (!text) return [];

  // If text has spaces or punctuation, preserve structure while segmenting each piece
  const chunks = text.split(/([ \t\r\n\u3000、。！？!?,.]+)/).map((s) => s.trim()).filter(Boolean);
  const allTokens: string[] = [];

  for (const chunk of chunks) {
    if (/^[、。！？!?,.]+$/.test(chunk)) {
      if (allTokens.length > 0) {
        allTokens[allTokens.length - 1] += chunk;
      }
      continue;
    }

    if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(chunk)) {
      const segs = segmentSingleJapaneseChunk(chunk);
      allTokens.push(...segs);
    } else {
      allTokens.push(chunk);
    }
  }

  return allTokens.length > 0 ? allTokens : [text.trim()];
}

// Words that can appear in BOTH English lyrics and Japanese Romaji depending on context
const AMBIGUOUS_EN_OR_ROMAJI_WORDS = new Set([
  'a', 'i', 'you', 'me', 'he', 'are', 'no', 'to', 'do', 'go', 'so',
  'make', 'made', 'mate', 'hate', 'dare', 'sake', 'wake', 'tame', 'kite', 'age',
  'name', 'same', 'take', 'date', 'bake', 'bare', 'hare', 'mare', 'ware',
  'mine', 'nine', 'one', 'none', 'bone', 'tone', 'zone',
  'ten', 'hen', 'men', 'ban', 'man', 'ran', 'kin', 'bun', 'gun', 'run', 'fun', 'son', 'ton',
  'mode', 'rode', 'wide', 'bite', 'poke', 'joke', 'rain', 'main', 'die', 'bye', 'sea', 'tea',
  'hero', 'zero', 'mama', 'papa', 'ok', 'oh', 'ah', 'ya',
]);

// Particles/words that bind leftward cleanly to a preceding Japanese word (e.g. "kimi no hero", "kimi to stay")
const PARTICLE_CAPABLE_AMBIGUOUS = new Set(['no', 'to', 'he', 'me', 'made']);

// Common Japanese Romaji words & particles unlikely to be English
const STRONG_JAPANESE_ROMAJI_WORDS = new Set<string>([
  ...Array.from(ROMAJI_MAP.keys()),
  'wa', 'ga', 'wo', 'ni', 'de', 'kara', 'made', 'yori', 'dake', 'hodo', 'kedo', 'keredo', 'noni', 'tte', 'towa',
  'kamo', 'kana', 'desu', 'masu', 'mashita', 'masen', 'deshita', 'datta', 'darou', 'teiru', 'teita', 'teru',
  'janai', 'kudasai', 'chanto', 'nani', 'nan', 'naze', 'doushite', 'doko', 'itsu', 'kore', 'sore', 'koko',
  'soko', 'asoko', 'konna', 'sonna', 'anna', 'donna', 'sou', 'kou', 'dou', 'ano', 'kono', 'sono', 'dono',
  'bokura', 'kimitachi', 'watashitachi', 'omae', 'minna', 'otona', 'sensei', 'kazoku', 'honto', 'kagi',
  'ne', 'yo', 'ka', 'sa', 'zo', 'na', 'mo', 'ya', 'wa', 'ee', 'nee', 'yuku', 'satte', 'shimau', 'shimatta', 'naku',
  'naite', 'waratte', 'omotte', 'shitte', 'wasurete', 'kagayaku', 'kagayaite', 'nagareru', 'nagarete',
  'afurete', 'koborete', 'hibiite', 'todokete', 'tsutaete', 'mamotte', 'shinjite', 'dakishimete',
  'arukidasu', 'hashiridasu', 'mitsumete', 'mitsukete', 'sagashite', 'kiete', 'ochite', 'ikite',
  'nemutte', 'mezamete', 'kanashii', 'ureshii', 'sabishii', 'samishii', 'yasashii', 'yasashiku', 'tsuyoi', 'yowai', 'akai',
  'aoi', 'shiroi', 'kuroi', 'kurai', 'akarui', 'fukai', 'tooi', 'chikai', 'itai', 'atarashii', 'furui',
  'hitoribocchi', 'omoikiri', 'sayounara', 'sayonara', 'shiranakatta', 'kudakechitta', 'tsukarekitta',
  'yabutte', 'sutete', 'dakareta', 'mitakunai', 'yonde', 'kaesu', 'tsukete', 'hajimete', 'nido', 'nidoto',
  'nante', 'yappari', 'yahari', 'chotto', 'sugoku', 'moshimo', 'tatoe', 'tatoeba', 'kanarazu', 'nagara',
  'bakari', 'sae', 'shika', 'gurai', 'mitai', 'rashii', 'hazu', 'wake', 'tame', 'iiyo', 'suki', 'daisuki',
  'daijoubu', 'arigatou', 'gomen', 'gomenne', 'ohayou', 'oyasumi', 'onegai', 'sumimasen', 'gomennasai',
]);

// High-confidence English lyric vocabulary (excluding CVCV/CVn Japanese homographs moved to AMBIGUOUS_EN_OR_ROMAJI_WORDS)
const STRONG_ENGLISH_WORDS = new Set([
  // Function words, pronouns, auxiliaries, prepositions (unambiguously English)
  'the', 'and', 'but', 'not', 'we', 'us', 'our', 'ours', 'my', 'your', 'yours', 'yourself',
  'his', 'him', 'she', 'her', 'hers', 'they', 'them', 'their', 'theirs', 'it', 'its', 'itself',
  'an', 'in', 'on', 'at', 'by', 'for', 'from', 'of', 'off', 'out', 'up', 'down', 'into', 'onto',
  'with', 'without', 'within', 'about', 'above', 'after', 'again', 'against', 'all', 'almost', 'alone',
  'along', 'already', 'also', 'although', 'always', 'am', 'among', 'another', 'any', 'anyone', 'anything',
  'around', 'as', 'away', 'back', 'be', 'because', 'been', 'before', 'behind', 'being', 'below', 'beside',
  'best', 'better', 'between', 'beyond', 'both', 'can', 'cannot', 'could', 'did', 'does', 'doing', 'done',
  'during', 'each', 'else', 'enough', 'even', 'ever', 'every', 'everybody', 'everyone', 'everything',
  'everywhere', 'few', 'first', 'forever', 'forgive', 'found', 'get', 'getting', 'give', 'given', 'goes',
  'going', 'gone', 'good', 'got', 'gotta', 'gonna', 'wanna', 'had', 'has', 'have', 'having', 'here', 'how',
  'however', 'if', 'inside', 'is', 'just', 'keep', 'knew', 'know', 'known', 'last', 'left', 'less', 'let',
  'lets', 'like', 'little', 'long', 'look', 'lost', 'love', 'many', 'may', 'maybe', 'might', 'more', 'most',
  'much', 'must', 'near', 'need', 'never', 'new', 'next', 'night', 'nobody', 'nor', 'nothing', 'now',
  'often', 'okay', 'old', 'once', 'only', 'open', 'or', 'other', 'otherwise', 'outside', 'over', 'own',
  'part', 'past', 'people', 'perhaps', 'please', 'put', 'quite', 'rather', 'real', 'really', 'right', 'said',
  'saw', 'say', 'saying', 'says', 'see', 'seem', 'seen', 'self', 'set', 'shall', 'should', 'show',
  'since', 'some', 'somebody', 'someone', 'something', 'sometimes', 'soon', 'sorry', 'stand', 'start', 'stay',
  'still', 'stop', 'such', 'sure', 'taken', 'taking', 'tell', 'than', 'thank', 'thanks', 'that',
  'then', 'there', 'these', 'thing', 'things', 'think', 'this', 'those', 'though', 'thought', 'through',
  'till', 'time', 'today', 'together', 'told', 'tomorrow', 'tonight', 'too', 'took', 'toward', 'towards',
  'true', 'try', 'turn', 'two', 'under', 'understand', 'until', 'upon', 'use', 'used', 'very', 'wait', 'walk',
  'want', 'wanted', 'wants', 'was', 'way', 'ways', 'well', 'went', 'were', 'what', 'whatever', 'when',
  'whenever', 'where', 'whether', 'which', 'while', 'who', 'whom', 'whose', 'why', 'will', 'wish', 'won',
  'wonder', 'wonderful', 'word', 'words', 'work', 'world', 'would', 'wrong', 'yeah', 'yes', 'yesterday',
  'yet', 'young',
  // Unambiguously English words (contain non-Romaji letters/clusters or non-Japanese endings)
  'shake', 'fake', 'cake', 'late', 'fate', 'rate', 'gate', 'state', 'create', 'escape',
  'game', 'fame', 'flame', 'blame', 'shame', 'frame', 'stone', 'phone',
  'throne', 'hope', 'rope', 'cope', 'nope', 'note', 'vote', 'side', 'hide', 'ride', 'tide', 'guide',
  'pride', 'bride', 'slide', 'shine', 'fine', 'pine', 'wine', 'line', 'design', 'sign', 'fire', 'desire',
  'higher', 'pure', 'cure', 'endure', 'erase', 'chase', 'base', 'case', 'face', 'pace', 'race', 'space', 'place',
  'grace', 'trace', 'rise', 'wise', 'size', 'prize', 'eye', 'eyes', 'lie', 'lies', 'tie', 'pie', 'high',
  'sigh', 'sky', 'fly', 'cry', 'dry', 'shy', 'pain', 'gain', 'vain', 'chain', 'brain',
  'train', 'stain', 'save', 'safe', 'wave', 'brave', 'grave', 'cave', 'gave', 'move', 'groove', 'prove', 'dove',
  'live', 'five', 'dive', 'drive', 'alive', 'arrive', 'survive', 'believe', 'dream', 'dreams', 'team', 'beam',
  'scream', 'stream', 'clean', 'mean', 'lean', 'keen', 'teen', 'green', 'queen', 'screen', 'feel', 'heal',
  'steal', 'deal', 'meal', 'hear', 'fear', 'dear', 'tear', 'tears', 'year', 'years', 'clear', 'gear', 'wear',
  'bear', 'swear', 'heart', 'apart', 'smart', 'art', 'dark', 'spark', 'mark', 'park', 'star', 'stars', 'far',
  'scar', 'car', 'war', 'bar', 'hard', 'card', 'guard', 'yard', 'ward', 'bird', 'third', 'burn', 'learn',
  'return', 'stun', 'spun', 'begun', 'pen', 'den', 'fan', 'van', 'plan', 'pan', 'win', 'sin', 'spin', 'thin', 'skin', 'twin',
  'begin', 'pin', 'tin', 'bin', 'fin', 'chin', 'grin', 'boy', 'toy', 'joy', 'enjoy', 'destroy', 'girl',
  'day', 'pay', 'play', 'pray', 'gray', 'grey', 'song', 'sing', 'ring', 'wing', 'king', 'bring', 'spring',
  'swing', 'sting', 'string', 'strong', 'along', 'belong', 'light', 'bright', 'fight', 'flight', 'sight',
  'tight', 'fright', 'delight', 'mind', 'find', 'kind', 'wind', 'blind', 'remind', 'hold', 'cold', 'gold',
  'bold', 'fold', 'sold', 'told', 'sweet', 'meet', 'feet', 'street', 'beat', 'heat', 'seat', 'meat', 'neat',
  'cheat', 'treat', 'repeat', 'eat', 'free', 'tree', 'three', 'agree', 'degree', 'deep', 'sleep', 'weep',
  'sweep', 'creep', 'steep', 'kiss', 'miss', 'bliss', 'fish', 'dish', 'top', 'drop', 'shop', 'pop', 'hop',
  'rock', 'lock', 'knock', 'shock', 'clock', 'block', 'broken', 'spoken', 'token', 'heaven', 'seven', 'driven',
  'angel', 'magic', 'music', 'baby', 'babe', 'lady', 'crazy', 'lazy', 'happy', 'pretty', 'ready', 'steady',
  'heavy', 'memory', 'memories', 'story', 'glory', 'victory', 'mystery', 'destiny', 'fantasy', 'melody',
  'harmony', 'symphony', 'energy', 'secret', 'quiet', 'silence', 'moment', 'water', 'letter', 'matter', 'bitter',
  'butter', 'summer', 'winter', 'silver', 'river', 'flower', 'power', 'tower', 'shower', 'hour', 'mirror',
  'error', 'terror', 'shadow', 'window', 'follow', 'hollow', 'yellow', 'pillow', 'sorrow', 'arrow', 'narrow',
  'blue', 'clue', 'glue', 'due', 'hue', 'cue', 'few', 'grew', 'drew', 'flew', 'blew', 'threw', 'view', 'cool',
  'fool', 'pool', 'tool', 'rule', 'school', 'moon', 'soon', 'noon', 'spoon', 'room', 'boom', 'doom', 'bloom',
  'gloom', 'soul', 'goal', 'town', 'crown', 'brown', 'drown', 'clown', 'sound', 'round', 'bound', 'ground',
  'pound', 'wound', 'loud', 'cloud', 'proud', 'crowd', 'shout', 'doubt', 'throughout', 'house', 'mouse', 'mouth',
  'south', 'youth', 'truth', 'touch', 'fast', 'vast', 'cast', 'blast', 'cost', 'host', 'ghost', 'post',
  'dust', 'rust', 'trust', 'burst', 'worst', 'thirst', 'rest', 'test', 'west', 'chest', 'guest', 'nest',
  'bless', 'dress', 'press', 'stress', 'mess', 'guess', 'peace', 'piece', 'voice', 'choice', 'noise', 'dance',
  'chance', 'glance', 'romance', 'advance', 'distance', 'sense', 'tense', 'fence', 'prince', 'twice', 'ice',
  'nice', 'dice', 'rice', 'price', 'slice', 'spice', 'life', 'wife', 'knife', 'strife', 'smile', 'mile',
  'style', 'hey', 'uh', 'uh-huh', 'uhhuh', 'mm-hmm', 'mmhmm', 'ooh', 'aah', 'wow', 'whoa', 'woah', 'nah',
  'boom', 'bang', 'clap', 'snap', 'step', 'come', 'home', 'become',
  'welcome', 'awesome', 'handsome', 'lone', 'lonely', 'holy', 'slowly', 'sadly', 'madly', 'badly', 'gladly',
  'truly', 'fully', 'finally', 'actually', 'suddenly', 'hood', 'wood', 'stood', 'food', 'mood', 'blood',
  'flood', 'book', 'hook', 'cook', 'shook', 'door', 'floor', 'poor', 'four', 'pour', 'sour', 'air', 'fair',
  'hair', 'pair', 'chair', 'stair', 'stairs', 'repair', 'despair', 'care', 'share', 'stare', 'scare', 'spare',
  'rare', 'pear', 'god', 'odd', 'nod', 'rod', 'hot', 'lot', 'pot', 'dot', 'shot', 'spot',
  'forgot', 'cut', 'shut', 'nut', 'hut', 'gut', 'foot', 'boot', 'root', 'shoot', 'suit', 'fruit', 'cute',
  'mute', 'flute', 'bit', 'fit', 'hit', 'kit', 'lit', 'pit', 'sit', 'wit', 'quit', 'split', 'met', 'net',
  'pet', 'wet', 'bet', 'jet', 'vet', 'forget', 'regret', 'big', 'dig', 'fig', 'gig', 'pig', 'wig', 'bad',
  'dad', 'lad', 'mad', 'pad', 'sad', 'glad', 'red', 'bed', 'fed', 'led', 'wed', 'dead', 'head', 'lead',
  'read', 'bread', 'spread', 'thread', 'instead', 'ahead', 'kid', 'hid', 'lid', 'rid', 'mid', 'void', 'stand',
  'hand', 'hands', 'land', 'band', 'sand', 'brand', 'grand', 'demand', 'command', 'friend', 'friends', 'end',
  'bend', 'lend', 'mend', 'send', 'tend', 'spend', 'blend', 'defend', 'pretend', 'depend', 'extend', 'bind',
  'grind', 'fond', 'bond', 'pond', 'second', 'feed', 'seed', 'weed', 'bleed', 'speed', 'breed', 'greed',
  'indeed', 'freed', 'heel', 'peel', 'reel', 'steel', 'wheel', 'kneel', 'fall', 'call', 'ball', 'hall',
  'mall', 'tall', 'wall', 'small', 'stall', 'bell', 'cell', 'fell', 'hell', 'sell', 'shell', 'smell',
  'spell', 'swell', 'yell', 'dwell', 'bill', 'fill', 'hill', 'kill', 'mill', 'pill', 'chill', 'drill',
  'grill', 'skill', 'spill', 'thrill', 'roll', 'doll', 'toll', 'full', 'bull', 'pull', 'wool', 'jump',
  'bump', 'dump', 'pump', 'lump', 'thump', 'camp', 'damp', 'lamp', 'ramp', 'stamp', 'champ', 'cramp',
  'ding', 'ping', 'zing', 'cling', 'fling', 'sling', 'hang', 'gang', 'rang', 'sang', 'clang', 'fang',
  'lung', 'hung', 'rung', 'sung', 'stung', 'swung', 'sprung', 'strung', 'bank', 'rank', 'sank', 'tank',
  'blank', 'drank', 'frank', 'plank', 'prank', 'shrank', 'spank', 'stank', 'drink', 'link', 'pink', 'sink',
  'wink', 'blink', 'brink', 'shrink', 'stink', 'black', 'hack', 'jack', 'lack', 'pack', 'rack', 'sack',
  'tack', 'crack', 'snack', 'stack', 'track', 'attack', 'check', 'deck', 'neck', 'peck', 'wreck', 'kick',
  'lick', 'pick', 'sick', 'tick', 'wick', 'brick', 'chick', 'click', 'flick', 'quick', 'slick', 'stick',
  'thick', 'trick', 'dock', 'mock', 'sock', 'flock', 'duck', 'luck', 'muck', 'suck', 'tuck', 'chuck',
  'cluck', 'pluck', 'stuck', 'struck', 'truck', 'push', 'bush', 'rush', 'hush', 'gush', 'crush', 'flush',
  'brush', 'blush', 'flash', 'crash', 'smash', 'trash', 'dash', 'cash', 'wash', 'loss', 'boss', 'cross',
  'toss', 'gloss', 'moss', 'glass', 'class', 'grass', 'pass', 'mass', 'list', 'mist', 'fist', 'twist',
  'exist', 'resist', 'assist', 'insist', 'persist', 'consist', 'gust', 'crust', 'gift', 'lift', 'rift',
  'sift', 'drift', 'shift', 'swift', 'theft', 'soft', 'loft', 'craft', 'draft', 'shaft', 'pant', 'rant',
  'grant', 'plant', 'chant', 'slant', 'bent', 'cent', 'dent', 'lent', 'rent', 'sent', 'tent', 'vent',
  'spent', 'event', 'silent', 'talent', 'present', 'parent', 'percent', 'accident', 'different', 'innocent',
  'mint', 'hint', 'lint', 'tint', 'print', 'splint', 'sprint', 'stint', 'front', 'blunt', 'grunt', 'hunt',
  'stunt', 'hurt', 'born', 'corn', 'horn', 'torn', 'worn', 'sworn', 'thorn', 'morning', 'evening',
  'afternoon', 'change', 'range', 'strange', 'orange', 'danger', 'stranger', 'finger', 'linger', 'singer',
  'hunger', 'anger', 'stronger', 'longer', 'younger', 'thunder', 'cover', 'lover', 'clever', 'fever',
  'lower', 'slower', 'faster', 'master', 'sister', 'mister', 'center', 'enter', 'member', 'remember',
  'media',
  'chose', 'choose', 'chosen', 'choosing', 'rose', 'roses', 'nose', 'pose', 'hose', 'noise', 'noises',
  'tease', 'ease', 'shone', 'shore', 'shoe', 'shoes', 'chime', 'choke', 'chop', 'chore',
  'season', 'reason', 'passion', 'mission', 'awake', 'adore', 'anymore',
  'spoke', 'woke', 'broke', 'stole', 'wade', 'nope',
  'remain', 'contain', 'explain', 'domain', 'golden', 'hidden', 'sudden', 'dozen', 'modern', 'human',
  'woman', 'women', 'listen', 'echo', 'halo', 'solo', 'photo', 'piano', 'tempo', 'rhythm',
  'white', 'shape', 'pause', 'amuse', 'refuse', 'abuse', 'fuse', 'muse',
  'site', 'unite', 'shade', 'parade', 'tape', 'pipe', 'ripe', 'swore', 'wore', 'woken',
  'demon', 'poison', 'maintain', 'page', 'rage', 'cage', 'wage', 'image', 'message',
  'passage', 'damage', 'manage', 'tongue', 'gaze', 'haze', 'daze', 'amaze', 'bean', 'june', 'rude',
]);

export function isExplicitEnglishNumericOrAbbrevToken(token: string): boolean {
  const normalized = (token || '')
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/．/g, '.');
  const clean = normalized
    .replace(/^[(\["'#*~♪★☆「『（【]+/, '')
    .replace(/[)\]"'.,!?;:~♪★☆」』）】]+$/, '');
  if (!clean || /[\u3040-\u30ff\u4e00-\u9faf]/.test(clean)) return false;

  // Letters + dot + digits (e.g. "no.1", "No.1", "NO.1", "vol.2", "ver.1", "part.3")
  if (/^[A-Za-z]{1,12}\.\s*\d+[A-Za-z]*$/.test(clean)) return true;

  // Common abbreviation + digits without dot ("No1", "Ver2", "Vol1")
  if (/^(?:no|vol|ver|pt|ch|ep)\d+[A-Za-z]*$/i.test(clean)) return true;

  // English ordinals ("1st", "2nd", "3rd", "4th")
  if (/^\d+(?:st|nd|rd|th)$/i.test(clean)) return true;

  // Dotted English acronyms / abbreviations ("A.M", "P.M", "O.K", "S.O.S", "T.V", "D.J", "U.S.A")
  if (/^[A-Za-z]\.(?:[A-Za-z0-9]\.?)+$/.test(clean)) return true;

  return false;
}

function extractAlphaCore(token: string): string {
  return (token || '')
    .trim()
    .replace(/^[^A-Za-z0-9']+/, '')
    .replace(/[^A-Za-z0-9']+$/, '')
    .toLowerCase();
}

function hasNonRomajiEnglishShape(coreLower: string): boolean {
  if (!coreLower || !/[a-z]/.test(coreLower)) return false;

  // Handle hyphenated words like "uh-huh" / "non-stop" vs Japanese "fu-fu-"
  if (coreLower.includes('-')) {
    const parts = coreLower.split('-').filter(Boolean);
    if (parts.length === 0) return false;
    return parts.some((p) => STRONG_ENGLISH_WORDS.has(p) || hasNonRomajiEnglishShape(p));
  }

  if (/[^a-z']/.test(coreLower)) return false;

  // Common English inflections of known strong English words (when not an explicit Japanese word)
  if (!STRONG_JAPANESE_ROMAJI_WORDS.has(coreLower) && coreLower.length >= 4) {
    if (coreLower.endsWith('ing') && (STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -3)) || STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -3) + 'e'))) {
      return true;
    }
    if (coreLower.endsWith('ed') && (STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -2)) || STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -1)))) {
      return true;
    }
    if (coreLower.endsWith('s') && (STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -1)) || (coreLower.endsWith('es') && STRONG_ENGLISH_WORDS.has(coreLower.slice(0, -2))))) {
      return true;
    }
  }

  // Letters/patterns absent from standard Japanese Hepburn Romaji
  if (/[lvxq]/.test(coreLower)) return true;
  if (/(?:'m|'ll|'ve|'re|'s|n't|'d|'t)$/.test(coreLower)) return true;
  // 'c' only appears in Hepburn inside 'ch' / 'cch' / 'tch' (chi, cha, chu, cho, hitoribocchi, meccha); any other 'c' is English
  const withoutCh = coreLower.replace(/c*ch|tch/g, '');
  if (/c/.test(withoutCh)) return true;
  // Wanakana leaves unconverted English consonant clusters or trailing consonants (except n)
  const hira = wanakana.toHiragana(coreLower);
  if (/[a-z]/.test(hira)) return true;

  return false;
}

/**
 * Classifies every token in a lyric line as English (`true`) vs Japanese Romaji (`false`),
 * resolving short/ambiguous words (like "you", "are", "me", "no", "to", "go", "make")
 * using neighboring tokens, whole-line language balance, and optional authoritative companion Japanese text.
 */
export function classifyLineTokensEnglishVsRomaji(
  tokens: string[],
  companionJapanese?: string
): boolean[] {
  if (!Array.isArray(tokens) || tokens.length === 0) return [];

  // When an authoritative companion Japanese line (e.g. from Fandom Wiki) is available:
  // - If it contains ONLY Japanese script and zero ASCII English, EVERY token on this line is Japanese.
  // - If it mixes Japanese + ASCII English (e.g. "さようなら (Just Breaking My Heart)"), ONLY tokens present
  //   as ASCII words inside the Japanese line are English.
  const compJp = (companionJapanese || '').trim();
  if (compJp && /[\u3040-\u30ff\u4e00-\u9faf]/.test(compJp)) {
    const asciiMatches = compJp.match(/[A-Za-z][A-Za-z0-9.'’\-]*/g) || [];
    const jpAsciiSet = new Set<string>();
    for (const m of asciiMatches) {
      const c = extractAlphaCore(m);
      if (c) jpAsciiSet.add(c);
      for (const part of m.split(/[-'’.]/)) {
        const pc = extractAlphaCore(part);
        if (pc) jpAsciiSet.add(pc);
      }
    }
    return tokens.map((tok, i) => {
      const trimmed = (tok || '').trim();
      if (!trimmed || /[\u3040-\u30ff\u4e00-\u9faf]/.test(trimmed)) return false;
      if (isExplicitEnglishNumericOrAbbrevToken(trimmed)) return true;
      if (/^[(\["']*no\.$/i.test(trimmed) && /^[(\["']*\d/.test((tokens[i + 1] || '').trim())) return true;
      if (asciiMatches.length === 0) return false;
      const core = extractAlphaCore(trimmed);
      if (!core) return false;
      return jpAsciiSet.has(core);
    });
  }

  type TokenClass = 'en' | 'jp' | 'ambig' | 'unknown';
  const inParen: boolean[] = [];
  let parenDepth = 0;
  for (const tok of tokens) {
    const s = (tok || '').trim();
    const startsOpen = /^[(\[]/.test(s);
    inParen.push(parenDepth > 0 || startsOpen);
    for (const ch of s) {
      if (ch === '(' || ch === '[') parenDepth++;
      else if ((ch === ')' || ch === ']') && parenDepth > 0) parenDepth--;
    }
  }

  const baseClasses: TokenClass[] = tokens.map((tok, idx) => {
    const trimmed = (tok || '').trim();
    if (!trimmed || /[\u3040-\u30ff\u4e00-\u9faf]/.test(trimmed)) return 'jp';

    if (isExplicitEnglishNumericOrAbbrevToken(trimmed)) return 'en';
    if (/^[(\["']*no\.$/i.test(trimmed) && /^[(\["']*\d/.test((tokens[idx + 1] || '').trim())) return 'en';

    const core = extractAlphaCore(trimmed);
    if (!core) return 'unknown';

    if (AMBIGUOUS_EN_OR_ROMAJI_WORDS.has(core)) return 'ambig';
    if (STRONG_ENGLISH_WORDS.has(core)) return 'en';
    if (STRONG_JAPANESE_ROMAJI_WORDS.has(core)) return 'jp';
    if (hasNonRomajiEnglishShape(core)) return 'en';

    return 'unknown';
  });

  let enCount = 0;
  let jpCount = 0;
  let unknownCount = 0;
  for (const c of baseClasses) {
    if (c === 'en') enCount++;
    else if (c === 'jp') jpCount++;
    else if (c === 'unknown') unknownCount++;
  }

  return baseClasses.map((cls, idx) => {
    if (cls === 'en') return true;
    if (cls === 'jp') return false;

    const tokStr = (tokens[idx] || '').trim();
    const core = extractAlphaCore(tokStr);
    const prevCls = idx > 0 ? baseClasses[idx - 1] : null;
    const nextCls = idx < baseClasses.length - 1 ? baseClasses[idx + 1] : null;

    if (cls === 'ambig') {
      // Japanese particles ("no", "to", "he", "me", "made") bind leftward to preceding Japanese/Romaji words
      if (PARTICLE_CAPABLE_AMBIGUOUS.has(core) && (prevCls === 'jp' || (prevCls === 'unknown' && enCount === 0))) {
        return false;
      }
      // Do not let parenthetical English vocals pull a leading ambiguous token like "No" / "A" if previous was Japanese
      const prevSameParen = idx > 0 && inParen[idx - 1] === inParen[idx] && prevCls === 'en';
      const nextSameParen = idx < tokens.length - 1 && inParen[idx + 1] === inParen[idx] && nextCls === 'en';
      if (prevSameParen || nextSameParen) return true;
      if (prevCls === 'jp' || nextCls === 'jp') return false;
      const sameParenIndices = tokens.map((_, tIdx) => tIdx).filter((tIdx) => inParen[tIdx] === inParen[idx]);
      const sameParenEnCount = sameParenIndices.filter((tIdx) => baseClasses[tIdx] === 'en').length;
      if (sameParenEnCount > jpCount) return true;
      if (jpCount > 0) return false;
      // Only treat ambiguous-only lines as English when NO non-English/unknown Romaji tokens exist in the clause
      if (enCount === 0 && unknownCount === 0 && sameParenIndices.length >= 2) {
        return true;
      }
      return false;
    }

    // 'unknown' Latin word: valid Wanakana shape & not in either core lexicon
    // Inside parenthetical vocals like "(Just nonDict Heart)", inherit surrounding English context
    if (inParen[idx]) {
      const hasAdjParenEn =
        (idx > 0 && inParen[idx - 1] && prevCls === 'en') ||
        (idx < tokens.length - 1 && inParen[idx + 1] && nextCls === 'en');
      if (hasAdjParenEn) return true;
    }

    const prevSameClauseEn =
      idx > 0 &&
      !inParen[idx - 1] &&
      baseClasses[idx - 1] === 'en' &&
      !/[)\],.!?]$/.test((tokens[idx - 1] || '').trim());
    const nextSameClauseEn =
      idx < tokens.length - 1 &&
      !inParen[idx + 1] &&
      baseClasses[idx + 1] === 'en' &&
      !/[(\[,]$/.test(tokStr);

    if (prevSameClauseEn && nextSameClauseEn) return true;
    if (core.length <= 2 && enCount >= 2 && jpCount === 0) return true;
    return false;
  });
}

/**
 * Joins Japanese/English mixed word tokens cleanly:
 * keeps spaces around English/Latin words (e.g. "Take me home", "君 と stay with me", "さようなら (Just Breaking My Heart)")
 * while omitting extra spaces between pure Japanese Kanji/Kana tokens.
 */
export function joinJapaneseTokensSmart(tokens: string[]): string {
  const cleanTokens = tokens.map((t) => (t || '').trim()).filter(Boolean);
  if (cleanTokens.length === 0) return '';
  let out = cleanTokens[0];
  for (let i = 1; i < cleanTokens.length; i++) {
    const prev = cleanTokens[i - 1];
    const curr = cleanTokens[i];
    const prevHasLatin = /[A-Za-z0-9]/.test(prev);
    const currHasLatin = /[A-Za-z0-9]/.test(curr);
    const prevHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(prev);
    const currHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(curr);
    const currStartsLatinOrParen = /^[(\["']?[A-Za-z0-9]/.test(curr);
    const prevEndsLatinOrParen = /[A-Za-z0-9'")\]]$/.test(prev);

    if (
      (prevHasLatin && currHasLatin) ||
      (prevHasJp && currHasLatin && currStartsLatinOrParen) ||
      (prevHasLatin && currHasJp && prevEndsLatinOrParen)
    ) {
      out += ' ' + curr;
    } else {
      out += curr;
    }
  }
  return out.trim();
}

/**
 * Translates an individual word offline without any AI or internet connection.
 * Preserves English words verbatim instead of converting them into bogus Hiragana.
 * @param token The input word
 * @param isDefaultRomaji Whether the source text is Romaji (true) or Japanese (false)
 * @param forceEnglish Optional context override when line context confirmed token is English
 */
export function offlineTranslateWord(
  token: string,
  isDefaultRomaji: boolean,
  forceEnglish?: boolean
): { main: string; romanization: string; japaneseText: string; furigana: string } {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { main: '', romanization: '', japaneseText: '', furigana: '' };
  }

  // Never transliterate genuine English words or English numbering/abbreviations (e.g. "no.1") into Hiragana/Katakana
  if (
    forceEnglish === true ||
    isExplicitEnglishNumericOrAbbrevToken(cleanToken) ||
    (forceEnglish !== false &&
      !/[\u3040-\u30ff\u4e00-\u9faf]/.test(cleanToken) &&
      isLikelyEnglishText(cleanToken))
  ) {
    return {
      main: cleanToken,
      romanization: cleanToken,
      japaneseText: cleanToken,
      furigana: '',
    };
  }

  // 1. SOURCE IS ROMAJI (Target: Japanese + Furigana)
  if (isDefaultRomaji) {
    const rKey = cleanToken.toLowerCase().replace(/[^a-z]/g, '');

    // Check dictionary (skip "you" when ambiguous unless explicitly forced Japanese via forceEnglish=false)
    const dictMatch = rKey === 'you' && forceEnglish !== false ? undefined : ROMAJI_MAP.get(rKey);
    if (dictMatch) {
      const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(dictMatch.kanji);
      return {
        main: cleanToken,
        romanization: cleanToken,
        japaneseText: dictMatch.kanji,
        furigana: hasKanji ? dictMatch.furigana : '',
      };
    }

    // Convert Romaji to natural Hiragana
    const hiragana = wanakana.toHiragana(cleanToken);
    if (/[A-Za-z]/.test(hiragana)) {
      return {
        main: cleanToken,
        romanization: cleanToken,
        japaneseText: cleanToken,
        furigana: '',
      };
    }

    // If cleanToken was all uppercase or English acronym, convert to Katakana
    const isUpper = /^[A-Z0-9]+$/.test(cleanToken);
    const japanese = isUpper ? wanakana.toKatakana(cleanToken) : hiragana;

    return {
      main: cleanToken,
      romanization: cleanToken,
      japaneseText: japanese,
      furigana: '', // Pure Hiragana/Katakana needs no furigana
    };
  }

  // 2. SOURCE IS JAPANESE (Target: Romaji + Furigana if Kanji)
  const dictMatch = KANJI_MAP.get(cleanToken);
  if (dictMatch) {
    const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(cleanToken);
    return {
      main: cleanToken,
      romanization: dictMatch.romaji,
      japaneseText: cleanToken,
      furigana: hasKanji ? dictMatch.furigana : '',
    };
  }

  // Check if token contains Kanji
  const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(cleanToken);
  if (hasKanji) {
    let constructedFurigana = '';
    let hasUnmappedKanji = false;
    for (const char of cleanToken) {
      if (SINGLE_KANJI_MAP[char]) {
        constructedFurigana += SINGLE_KANJI_MAP[char].furigana;
      } else if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(char)) {
        hasUnmappedKanji = true;
        constructedFurigana += char;
      } else if (wanakana.isHiragana(char) || wanakana.isKatakana(char)) {
        constructedFurigana += wanakana.toHiragana(char);
      } else {
        constructedFurigana += char;
      }
    }

    const safeFurigana =
      !hasUnmappedKanji &&
      constructedFurigana !== cleanToken &&
      !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(constructedFurigana)
        ? constructedFurigana
        : '';
    const constructedRomaji = safeFurigana ? wanakana.toRomaji(safeFurigana) : '';

    return {
      main: cleanToken,
      romanization: constructedRomaji || wanakana.toRomaji(cleanToken),
      japaneseText: cleanToken,
      furigana: safeFurigana,
    };
  }

  // Pure Kana or Latin
  const romaji = wanakana.toRomaji(cleanToken);
  return {
    main: cleanToken,
    romanization: romaji,
    japaneseText: cleanToken,
    furigana: '', // No furigana required for pure Kana
  };
}

/**
 * Translates an entire array of lyric lines offline.
 * Returns the updated lines with preserved timings, per-word readings, and furigana.
 */
export function offlineTranslateAllLyricLines<T extends {
  id: string;
  text: string;
  startTime: number | null;
  endTime: number | null;
  words?: KaraokeWord[];
  romanization?: string;
  japaneseText?: string;
  ruby?: string;
  furigana?: string;
}>(
  lines: T[],
  isDefaultRomaji: boolean
): T[] {
  return lines.map((line) => {
    let baseWords = line.words && line.words.length > 0 ? line.words : [];

    if (baseWords.length === 0) {
      const tokens = isDefaultRomaji
        ? line.text.trim().split(/\s+/).filter(Boolean)
        : segmentJapaneseText(line.text);
      baseWords = tokens.map((tok, wi) => ({
        id: `word-${line.id}-${wi}-${Date.now()}`,
        text: tok,
        startTime: line.startTime ?? 0,
        endTime: line.endTime ?? 0,
        romanization: isDefaultRomaji ? tok : '',
        japaneseText: !isDefaultRomaji ? tok : '',
        ruby: '',
        furigana: '',
        translation: '',
        color: '#FF2A85',
      }));
    }

    const lineSourceTokens = baseWords.map((w) =>
      isDefaultRomaji ? (w.romanization || w.text) : (w.japaneseText || w.text)
    );
    const tokenIsEnglish = classifyLineTokensEnglishVsRomaji(
      lineSourceTokens,
      isDefaultRomaji ? line.japaneseText : undefined
    );

    const updatedWords: KaraokeWord[] = baseWords.map((word, wIdx) => {
      const sourceText = lineSourceTokens[wIdx];
      const trans = offlineTranslateWord(sourceText, isDefaultRomaji, tokenIsEnglish[wIdx]);

      return {
        ...word,
        text: word.text,
        romanization: trans.romanization,
        japaneseText: trans.japaneseText,
        ruby: trans.furigana,
        furigana: trans.furigana,
      };
    });

    const lineRomaji = updatedWords.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
    const lineJapanese = joinJapaneseTokensSmart(updatedWords.map((w) => w.japaneseText || w.text));
    const lineFurigana = updatedWords.map((w) => w.furigana || '').filter(Boolean).join(' ').trim();

    return {
      ...line,
      romanization: lineRomaji,
      japaneseText: lineJapanese,
      ruby: lineFurigana,
      furigana: lineFurigana,
      words: updatedWords,
    };
  });
}

export function isLikelyEnglishText(text: string, companionJapanese?: string): boolean {
  const clean = (text || '').trim();
  if (!clean || /[\u3040-\u30ff\u4e00-\u9faf]/.test(clean)) return false;

  const compJp = (companionJapanese || '').trim();
  if (compJp && /[\u3040-\u30ff\u4e00-\u9faf]/.test(compJp) && !/[A-Za-z]/.test(compJp)) {
    // Authoritative Japanese companion line has zero ASCII letters -> line is Japanese, never English
    return false;
  }

  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;

  if (tokens.length === 1 && !(compJp && /[\u3040-\u30ff\u4e00-\u9faf]/.test(compJp))) {
    if (isExplicitEnglishNumericOrAbbrevToken(tokens[0])) return true;
    const core = extractAlphaCore(tokens[0]);
    if (!core) return false;
    if (STRONG_ENGLISH_WORDS.has(core)) return true;
    if (STRONG_JAPANESE_ROMAJI_WORDS.has(core)) return false;
    return hasNonRomajiEnglishShape(core);
  }

  const enFlags = classifyLineTokensEnglishVsRomaji(tokens, companionJapanese);
  const alphaIndices = tokens
    .map((t, i) => (/[A-Za-z]/.test(t) ? i : -1))
    .filter((i) => i >= 0);
  if (alphaIndices.length === 0) return false;

  // Treat a multi-word line as pure English only when EVERY alphabetic token classifies as English.
  // Mixed lines ("omoikiri naite Good bye", "sayounara (Just Breaking My Heart)") return false so
  // their Japanese Romaji words convert cleanly while English words remain verbatim.
  return alphaIndices.every((i) => enFlags[i]);
}

/**
 * Guarantees that every line and word has full Romaji, Japanese, and Furigana/Ruby.
 * Used when lines are received from ANY transcriber (Manual, Unlimited, AI, or Studio project).
 */
export function ensureCompleteLyricReadings<T extends {
  id: string;
  text: string;
  romanization?: string;
  japaneseText?: string;
  furigana?: string;
  translation?: string;
  words?: KaraokeWord[];
}>(lines: T[]): T[] {
  return lines.map((line) => {
    const rawTextHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(line.text || '');
    const compJpText = (line.japaneseText || '').trim();
    const lineRomExisting = (line.romanization || '').trim();
    const wordList = line.words || [];

    // Fast path: if line + every word already have romanization & japaneseText (and valid Kanji-only furigana),
    // skip heavy bilingual token classification and dictionary translation (unless an English abbrev like "no.1" was misconverted to kana like "の.1")
    const hasBogusAbbrevKana =
      wordList.some((w) => {
        const wr = (w.romanization || w.text || '').trim();
        const wj = (w.japaneseText || '').trim();
        return Boolean(wr && wj && isExplicitEnglishNumericOrAbbrevToken(wr) && /[\u3040-\u30ff]/.test(wj));
      }) ||
      (lineRomExisting
        .split(/\s+/)
        .some((tok) => isExplicitEnglishNumericOrAbbrevToken(tok)) &&
        /[ぁ-ん]\.\s*\d/.test(compJpText));

    const alreadyHasAllReadings =
      !hasBogusAbbrevKana &&
      Boolean(lineRomExisting) &&
      Boolean(compJpText) &&
      (wordList.length === 0 ||
        wordList.every((w) => {
          const wr = (w.romanization || '').trim();
          const wj = (w.japaneseText || '').trim();
          if (!wr || !wj) return false;
          if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(wj)) {
            const wf = (w.furigana || w.ruby || '').trim();
            return Boolean(wf) && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(wf);
          }
          return true;
        }));

    if (alreadyHasAllReadings) {
      let wordsChanged = false;
      const cleanWords: KaraokeWord[] = wordList.map((w) => {
        const wj = (w.japaneseText || w.text || '').trim();
        const rawF = (w.furigana || w.ruby || '').trim();
        const hasK = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wj);
        const safeF = hasK && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(rawF) && rawF !== wj ? rawF : '';
        if (safeF === (w.furigana || '') && safeF === (w.ruby || '')) return w;
        wordsChanged = true;
        return { ...w, furigana: safeF, ruby: safeF };
      });
      const lineHasK = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(compJpText || line.text);
      const rawLineF = (line.furigana || '').trim();
      const safeLineF = lineHasK && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(rawLineF) ? rawLineF : '';
      if (!wordsChanged && safeLineF === (line.furigana || '')) {
        return line;
      }
      return {
        ...line,
        furigana: safeLineF,
        words: cleanWords,
      };
    }

    const compHasKanjiOrKata = /[\u4e00-\u9faf\u3400-\u4dbf\u30a0-\u30ff]/.test(compJpText);
    const compHasAnyJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(compJpText);
    const wordTextsForContext = wordList.map((w) => w.romanization || w.text || w.japaneseText || '');
    const wordIsEnglish = classifyLineTokensEnglishVsRomaji(
      wordTextsForContext,
      compHasAnyJp ? compJpText : undefined
    );
    const wordIsEnglishStrict = classifyLineTokensEnglishVsRomaji(wordTextsForContext);
    const hasJapaneseChars =
      rawTextHasJp ||
      compHasKanjiOrKata ||
      (compHasAnyJp && !(wordIsEnglishStrict.length > 0 && wordIsEnglishStrict.every(Boolean)));
    const lineLooksEnglish =
      !hasJapaneseChars &&
      (wordIsEnglish.length > 0
        ? wordIsEnglish.every(Boolean)
        : isLikelyEnglishText(line.text || line.romanization || '', compHasAnyJp ? compJpText : undefined));

    const enrichedWords: KaraokeWord[] = wordList.map((w, wIdx) => {
      let wordRom = (w.romanization || '').trim();
      let wordJap = (w.japaneseText || '').trim();
      let wordFuri = (w.furigana || w.ruby || '').trim();
      const rawWordHasNoJp = !/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.text || wordRom || '');
      const isBogusAbbrevKana =
        rawWordHasNoJp &&
        isExplicitEnglishNumericOrAbbrevToken(wordRom || w.text) &&
        /[\u3040-\u30ff]/.test(wordJap);
      const isBogusEnglishKana =
        isBogusAbbrevKana ||
        (rawWordHasNoJp &&
          !compHasKanjiOrKata &&
          (lineLooksEnglish || (Boolean(wordIsEnglish[wIdx]) && Boolean(wordIsEnglishStrict[wIdx]))) &&
          Boolean(wordJap) &&
          !/[\u4e00-\u9faf\u3400-\u4dbf\u30a0-\u30ff]/.test(wordJap) &&
          wordJap === wanakana.toHiragana((wordRom || w.text || '').toLowerCase()));
      const wordHasJp = !isBogusEnglishKana && /[\u3040-\u30ff\u4e00-\u9faf]/.test(wordJap || w.text || '');
      const tokIsEn = !wordHasJp && (lineLooksEnglish || Boolean(wordIsEnglish[wIdx]) || isBogusAbbrevKana);
      const wordJapNeedsConversion =
        !tokIsEn && (!wordJap || !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wordJap));

      if (tokIsEn) {
        wordRom = wordRom || w.text;
        wordJap =
          wordJap && !isBogusEnglishKana && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wordJap)
            ? wordJap
            : (wordRom || w.text);
        wordFuri = '';
      } else if (!wordRom || wordJapNeedsConversion) {
        if (wordJap && !wordJapNeedsConversion) {
          const trans = offlineTranslateWord(wordJap, false, false);
          if (!wordRom) wordRom = trans.romanization || wanakana.toRomaji(wordJap);
          if (!wordFuri) wordFuri = trans.furigana || '';
        } else if (wordRom || w.text) {
          const romSrc = wordRom || w.text;
          const trans = offlineTranslateWord(romSrc, true, false);
          if (!wordRom) wordRom = trans.romanization || w.text;
          if (wordJapNeedsConversion) wordJap = trans.japaneseText || wanakana.toHiragana(romSrc);
          if (!wordFuri) wordFuri = trans.furigana || '';
        }
      }

      // Strict Furigana rule: only show furigana if word contains Kanji (漢字), and furigana has no Kanji
      const wordHasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wordJap || w.text);
      if (!wordHasKanji || /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wordFuri)) {
        wordFuri = '';
      } else if (!wordFuri && wordRom) {
        const kana = wanakana.toHiragana(wordRom);
        if (kana && kana !== wordJap) {
          wordFuri = kana;
        }
      }

      return {
        id: w.id || `w-${wIdx}-${Date.now()}`,
        text: w.text || wordRom || wordJap,
        romanization: wordRom,
        japaneseText: wordJap,
        furigana: wordFuri,
        ruby: wordFuri,
        translation: w.translation || '',
        startTime: w.startTime,
        endTime: w.endTime,
        color: w.color || '#FF2A85',
      };
    });

    let lineRom = (line.romanization || '').trim();
    let lineJap = (line.japaneseText || '').trim();
    let lineFuri = (line.furigana || '').trim();

    if (!lineRom && enrichedWords.length > 0) {
      lineRom = enrichedWords.map((w) => w.romanization || w.text).join(' ').trim();
    }

    // Repair lineJap if missing, still unconverted Latin, or contains unconverted Romaji segments when !lineLooksEnglish
    const lineJapHasAnyJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap);
    const lineJapHasStrayRomaji =
      !lineLooksEnglish &&
      lineJapHasAnyJp &&
      /[A-Za-z]{2,}/.test(lineJap) &&
      (() => {
        const jToks = lineJap.split(/\s+/).filter(Boolean);
        const jEn = classifyLineTokensEnglishVsRomaji(jToks);
        return jToks.some(
          (jt, ji) =>
            !/[\u3040-\u30ff\u4e00-\u9faf]/.test(jt) &&
            /[A-Za-z]{2,}/.test(jt) &&
            !jEn[ji]
        );
      })();

    if (lineLooksEnglish && lineJapHasAnyJp && !rawTextHasJp) {
      lineJap =
        enrichedWords.length > 0
          ? joinJapaneseTokensSmart(enrichedWords.map((w) => w.japaneseText || w.text))
          : (lineRom || line.text);
    } else if (
      (!lineJap || hasBogusAbbrevKana || (!lineLooksEnglish && (!lineJapHasAnyJp || lineJapHasStrayRomaji))) &&
      enrichedWords.length > 0
    ) {
      const rebuilt = joinJapaneseTokensSmart(enrichedWords.map((w) => w.japaneseText || w.text));
      if (rebuilt && (/[\u3040-\u30ff\u4e00-\u9faf]/.test(rebuilt) || lineLooksEnglish || hasBogusAbbrevKana)) {
        lineJap = rebuilt;
      }
    }
    if (!lineFuri && enrichedWords.length > 0) {
      lineFuri = enrichedWords
        .map((w) => w.furigana || '')
        .filter(Boolean)
        .join(' ')
        .trim();
    }

    if (!lineRom || !lineJap || (!lineLooksEnglish && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap))) {
      if (lineLooksEnglish) {
        lineRom = lineRom || line.text;
        lineJap = lineJap && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap) ? lineJap : line.text;
        lineFuri = '';
      } else if (lineJap && /[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap)) {
        const trans = offlineTranslateWord(lineJap, false, false);
        if (!lineRom) lineRom = trans.romanization || wanakana.toRomaji(lineJap);
        if (!lineFuri) lineFuri = trans.furigana || '';
      } else {
        const srcText = lineRom || line.text || '';
        const srcTokens = srcText.trim().split(/\s+/).filter(Boolean);
        const enFlags = classifyLineTokensEnglishVsRomaji(
          srcTokens,
          compHasAnyJp ? compJpText : undefined
        );
        const convParts = srcTokens.map((tok, i) => offlineTranslateWord(tok, !hasJapaneseChars, enFlags[i]));
        if (!lineRom) lineRom = convParts.map((c) => c.romanization || c.main).join(' ').trim() || srcText;
        if (!lineJap || !/[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap)) {
          lineJap = joinJapaneseTokensSmart(convParts.map((c) => c.japaneseText || c.main)) || srcText;
        }
        if (!lineFuri) lineFuri = convParts.map((c) => c.furigana || '').filter(Boolean).join(' ').trim();
      }
    }

    // Strict Furigana rule: only show furigana if line contains Kanji (漢字)
    const lineHasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(lineJap || line.text);
    if (!lineHasKanji) {
      lineFuri = '';
    } else if (!lineFuri && enrichedWords.length > 0) {
      lineFuri = enrichedWords
        .map((w) => w.furigana || '')
        .filter(Boolean)
        .join(' ')
        .trim();
    }

    return {
      ...line,
      romanization: lineRom,
      japaneseText: lineJap,
      furigana: lineFuri,
      words: enrichedWords,
    };
  });
}

const SMALL_COMBINING_KANA = new Set(Array.from('ゃゅょぁぃぅぇぉャュョァィゥェォヵヶゎヮ'));
const KANA_LONG_VOWEL_PAIR = new Map<string, string>([
  ['あ', 'あ'], ['か', 'あ'], ['さ', 'あ'], ['た', 'あ'], ['な', 'あ'], ['は', 'あ'], ['ま', 'あ'], ['や', 'あ'], ['ら', 'あ'], ['わ', 'あ'],
  ['が', 'あ'], ['ざ', 'あ'], ['だ', 'あ'], ['ば', 'あ'], ['ぱ', 'あ'], ['ゃ', 'あ'],
  ['い', 'い'], ['き', 'い'], ['し', 'い'], ['ち', 'い'], ['に', 'い'], ['ひ', 'い'], ['み', 'い'], ['り', 'い'], ['ぎ', 'い'], ['じ', 'い'], ['ぢ', 'い'], ['び', 'い'], ['ぴ', 'い'], ['ぃ', 'い'],
  ['う', 'う'], ['く', 'う'], ['す', 'う'], ['つ', 'う'], ['ぬ', 'う'], ['ふ', 'う'], ['む', 'う'], ['ゆ', 'う'], ['る', 'う'], ['ぐ', 'う'], ['ず', 'う'], ['づ', 'う'], ['ぶ', 'う'], ['ぷ', 'う'], ['ゅ', 'う'],
  ['え', 'え'], ['け', 'え'], ['せ', 'え'], ['て', 'え'], ['ね', 'え'], ['へ', 'え'], ['め', 'え'], ['れ', 'え'], ['げ', 'え'], ['ぜ', 'え'], ['で', 'え'], ['べ', 'え'], ['ぺ', 'え'], ['ぇ', 'え'],
  ['お', 'お'], ['こ', 'お'], ['そ', 'お'], ['と', 'お'], ['の', 'お'], ['ほ', 'お'], ['も', 'お'], ['よ', 'お'], ['ろ', 'お'], ['を', 'お'], ['ご', 'お'], ['ぞ', 'お'], ['ど', 'お'], ['ぼ', 'お'], ['ぽ', 'お'], ['ょ', 'お'],
]);

function countKanaMoraUnits(kanaText: string): number {
  const chars = Array.from(kanaText || '');
  let morae = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (SMALL_COMBINING_KANA.has(ch)) continue;
    if (ch === 'っ' || ch === 'ッ') {
      // Geminate stop holds a short crisp beat
      morae += 0.58;
    } else if (ch === 'ん' || ch === 'ン') {
      morae += 0.88;
    } else if (ch === 'ー') {
      // Sustained katakana long vowel
      morae += 0.92;
    } else if (/[\u3041-\u309f\u30a1-\u30ff]/.test(ch)) {
      const prev = i > 0 ? chars[i - 1] : '';
      const hiraCh = wanakana.toHiragana(ch);
      const hiraPrev = prev ? wanakana.toHiragana(prev) : '';
      // Long vowel extension (e.g. "う" after "お"/"ょ", "い" after "え") slightly smoother (~0.82 mora)
      if (
        (hiraCh === 'う' && KANA_LONG_VOWEL_PAIR.get(hiraPrev) === 'お') ||
        (hiraCh === 'い' && KANA_LONG_VOWEL_PAIR.get(hiraPrev) === 'え') ||
        (hiraPrev && KANA_LONG_VOWEL_PAIR.get(hiraPrev) === hiraCh)
      ) {
        morae += 0.82;
      } else {
        morae += 1.0;
      }
    }
  }
  return morae;
}

function countEnglishSyllableUnits(engText: string): number {
  const cleaned = (engText || '')
    .replace(/['’]/g, '')
    .replace(/[^A-Za-z0-9\s\-]/g, ' ')
    .trim();
  if (!cleaned) return 0;

  let total = 0;
  for (const part of cleaned.split(/[\s\-]+/)) {
    if (!part) continue;
    if (/^\d+$/.test(part)) {
      total += Math.max(1, Math.min(6, part.length * 1.4));
      continue;
    }
    const isUpperChant = part.length >= 2 && part === part.toUpperCase() && /[A-Z]/.test(part);
    let word = part.toLowerCase().replace(/[^a-z]/g, '');
    if (!word) continue;

    let syllables = 1;
    if (word.length > 3) {
      // Normalize silent suffixes and common English endings
      const trimmed = word
        .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '')
        .replace(/^y/, '');
      const vowelGroups = trimmed.match(/[aeiouy]{1,2}/g);
      syllables = vowelGroups ? Math.max(1, vowelGroups.length) : 1;
      // Restore consonant + "le" syllable (e.g. "little", "people")
      if (/[^aeiouy]le$/.test(word)) {
        syllables += 1;
      }
    } else {
      const v = word.match(/[aeiouy]+/g);
      syllables = v ? Math.max(1, v.length) : 1;
    }

    // Sung English syllables average ~1.18 Japanese morae each; uppercase shout gets sustained hold
    const baseUnits = Math.max(0.9, syllables * 1.15);
    total += isUpperChant ? baseUnits * 1.25 : baseUnits;
  }

  return total;
}

function countLatinSyllableMoraUnits(latinText: string, isEnglishHint?: boolean): number {
  if (isEnglishHint) {
    return countEnglishSyllableUnits(latinText);
  }

  const cleaned = latinText
    .replace(/([nN])'([aeiouyAEIOUY])/g, '$1n$2')
    .replace(/['’\-]/g, '')
    .replace(/[^A-Za-z0-9]/g, ' ')
    .trim();
  if (!cleaned) return 0;

  let total = 0;
  for (const part of cleaned.split(/\s+/)) {
    if (!part) continue;
    if (/^\d+$/.test(part)) {
      total += Math.max(1.2, Math.min(6, part.length * 1.8));
      continue;
    }

    const lower = part.toLowerCase();
    const isUpperChant = part.length >= 2 && part === part.toUpperCase() && /[A-Z]/.test(part);

    // Convert Hepburn/Kunrei Romaji to Hiragana for exact mora segmentation (handles kya/sha/chi/tsu/kyou/sayounara)
    const hira = wanakana.toHiragana(lower, { customKanaMapping: { 'n\'': 'ん' } });
    const hiraKanaOnly = hira.replace(/[^\u3041-\u309fー]/g, '');
    const leftoverLatin = hira.replace(/[\u3041-\u309fー]/g, '').trim();

    let wordMorae = hiraKanaOnly ? countKanaMoraUnits(hiraKanaOnly) : 0;

    if (leftoverLatin) {
      // Glide-aware fallback for any unconverted Latin fragments
      let i = 0;
      while (i < leftoverLatin.length) {
        const ch = leftoverLatin[i];
        const prev = i > 0 ? leftoverLatin[i - 1] : '';
        // 'y' before a vowel is a glide consonant (kya, yo, yu), not an independent vowel
        const isVowel =
          'aeiou'.includes(ch) ||
          (ch === 'y' && (i + 1 >= leftoverLatin.length || !'aeiou'.includes(leftoverLatin[i + 1])) && !'aeiou'.includes(prev));
        if (isVowel) {
          let vEnd = i + 1;
          while (vEnd < leftoverLatin.length && 'aeiou'.includes(leftoverLatin[vEnd])) {
            vEnd++;
          }
          const vRun = leftoverLatin.slice(i, vEnd);
          wordMorae += vRun.length === 1 ? 1.0 : 1.0 + (vRun.length - 1) * 0.78;
          i = vEnd;
        } else if (ch === 'n' && (i + 1 >= leftoverLatin.length || !'aeiouy'.includes(leftoverLatin[i + 1]))) {
          wordMorae += 0.88;
          i++;
        } else if (i + 1 < leftoverLatin.length && leftoverLatin[i + 1] === ch && !'aeiouyn'.includes(ch)) {
          wordMorae += 0.52;
          i += 2;
        } else {
          i++;
        }
      }
    }

    const baseUnits = Math.max(0.9, wordMorae);
    total += isUpperChant && part.length <= 3 ? baseUnits * 1.08 : baseUnits;
  }

  return total;
}

/**
 * Estimates the vocal singing weight (in Japanese morae / syllables) of a lyric token.
 * Punctuation-only tokens receive near-zero weight; Kanji tokens use furigana/dictionary readings
 * instead of naive character length so e.g. "東京" (4 morae) > "へ" (1 mora).
 */
export function estimateVocalMoraCount(
  token: string,
  readingHint?: string,
  isEnglishHint?: boolean
): number {
  const raw = String(token || '').trim();
  if (!raw) return 0.1;

  // Strip surrounding pure punctuation/symbols; count trailing elongation marks (~, ー) & phrase punctuation holds
  const tildeBoost = (raw.match(/[~～ー]/g) || []).length * 0.45;
  const hasEllipsisOrStrongHold = /(?:\.{2,}|…|—|!|\?)\s*$/.test(raw);
  const hasPhraseComma = /[,、;]\s*$/.test(raw);
  const phraseHoldBoost = hasEllipsisOrStrongHold ? 0.22 : hasPhraseComma ? 0.12 : 0;

  const stripped = raw.replace(/[\s()\[\]{}<>「」『』【】.,!?'"`・…—–\-♪♫★☆、。]+/g, '');
  if (!stripped) return 0.08;

  const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(stripped);
  const hasKana = /[\u3040-\u30ff]/.test(stripped);

  // Use explicit reading hint (e.g. furigana or romaji) when available for Kanji
  if (hasKanji && readingHint && readingHint.trim()) {
    const hint = readingHint.trim();
    if (/[\u3040-\u30ff]/.test(hint)) {
      const m = countKanaMoraUnits(hint);
      if (m > 0) return Math.max(0.6, m + tildeBoost * 0.45 + phraseHoldBoost);
    } else if (/[A-Za-z]/.test(hint)) {
      const m = countLatinSyllableMoraUnits(hint, false);
      if (m > 0) return Math.max(0.6, m + tildeBoost * 0.45 + phraseHoldBoost);
    }
  }

  if (hasKanji) {
    // Resolve via built-in dictionary when available
    const tr = offlineTranslateWord(stripped, false, false);
    if (tr.furigana && /[\u3040-\u30ff]/.test(tr.furigana)) {
      const m = countKanaMoraUnits(tr.furigana);
      if (m > 0) return Math.max(0.6, m + tildeBoost * 0.45 + phraseHoldBoost);
    }
    if (tr.romanization && /[A-Za-z]/.test(tr.romanization)) {
      const m = countLatinSyllableMoraUnits(tr.romanization, false);
      if (m > 0) return Math.max(0.6, m + tildeBoost * 0.45 + phraseHoldBoost);
    }

    // Fallback: Kanji average ~2.05 morae + kana morae + latin morae
    const kanjiCount = (stripped.match(/[\u4e00-\u9faf\u3400-\u4dbf]/g) || []).length;
    const kanaMora = countKanaMoraUnits(stripped);
    const latinPart = stripped.replace(/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/g, ' ').trim();
    const latinMora = latinPart ? countLatinSyllableMoraUnits(latinPart, isEnglishHint) : 0;
    return Math.max(0.8, kanjiCount * 2.05 + kanaMora + latinMora + tildeBoost * 0.45 + phraseHoldBoost);
  }

  if (hasKana) {
    const kanaMora = countKanaMoraUnits(stripped);
    const latinPart = stripped.replace(/[\u3040-\u30ffー]/g, ' ').trim();
    const latinMora = latinPart ? countLatinSyllableMoraUnits(latinPart, isEnglishHint) : 0;
    return Math.max(0.5, kanaMora + latinMora + tildeBoost * 0.4 + phraseHoldBoost);
  }

  // Pure Romaji / English / Numbers
  const detectedEn =
    typeof isEnglishHint === 'boolean'
      ? isEnglishHint
      : isLikelyEnglishText(stripped);
  return Math.max(0.5, countLatinSyllableMoraUnits(stripped, detectedEn) + tildeBoost * 0.45 + phraseHoldBoost);
}

/**
 * Distributes word startTime/endTime across [lineStart, lineEnd] proportional to
 * each token's estimated singing mora weight, keeping particles audible (never too fast),
 * capping long compound tokens (never too slow), and preserving full slow phrase spans.
 */
const FAST_JP_PARTICLES = new Set([
  'wa', 'ga', 'wo', 'o', 'ni', 'no', 'to', 'de', 'mo', 'e', 'ka', 'ya', 'ne', 'yo', 'na', 'te', 'tte', 'n', 'sa', 'zo', 'ze',
  'は', 'が', 'を', 'に', 'の', 'と', 'で', 'も', 'へ', 'か', 'や', 'ね', 'よ', 'な', 'て', 'って', 'ん', 'さ', 'ぞ', 'ぜ',
]);

export function distributeMoraWordTimings(
  tokens: string[],
  lineStart: number,
  lineEnd: number,
  readingHints?: Array<string | undefined>,
  isEnglishFlags?: boolean[]
): Array<{ text: string; startTime: number; endTime: number }> {
  const safeTokens = tokens.map((t) => String(t || '').trim()).filter(Boolean);
  if (safeTokens.length === 0) return [];

  const s = Number.isFinite(lineStart) ? Math.max(0, lineStart) : 0;
  const e = Number.isFinite(lineEnd) && lineEnd > s + 0.04 ? lineEnd : s + Math.max(0.3, safeTokens.length * 0.25);
  const span = Math.max(0.06, e - s);

  if (safeTokens.length === 1) {
    return [{
      text: safeTokens[0],
      startTime: Number(s.toFixed(3)),
      endTime: Number(e.toFixed(3)),
    }];
  }

  const autoEnFlags = isEnglishFlags || classifyLineTokensEnglishVsRomaji(safeTokens);
  const lastIdx = safeTokens.length - 1;
  const rawBaseMorae: number[] = [];
  const weights = safeTokens.map((tok, i) => {
    const hint = readingHints?.[i];
    const base = Math.max(0.12, estimateVocalMoraCount(tok, hint, autoEnFlags[i]));
    rawBaseMorae.push(base);
    // Gentle sublinear curve for long compounds (>= 3 morae) so they don't monopolize line duration
    const smoothedBase = base > 2.4 ? 2.4 + Math.pow(base - 2.4, 0.84) : base;

    const cleanLower = tok.toLowerCase().replace(/[\s()\[\]{}<>「」『』.,!?'"`・…—–\-♪♫★☆、。~～]+/g, '');
    const hintLower = (hint || '').toLowerCase().trim();
    const isParticle = cleanLower.length > 0 && (FAST_JP_PARTICLES.has(cleanLower) || FAST_JP_PARTICLES.has(hintLower));
    const hasLongVowelHold = /(?:ou|oo|uu|aa|ee|ii|ei|ー)[!?~….,、]*$/i.test(tok) || /[~～]{1,3}/.test(tok);
    const hasClauseEnd = /[,、;!?…\.]$/.test(tok);
    const isParenCall = /^\(.*\)$/.test(tok);

    let mult = 1.0;
    let tailAdd = 0;
    if (i === lastIdx) {
      // Bounded phrase-ending sustain (fixed morae instead of multiplying long multi-syllable words)
      tailAdd = safeTokens.length >= 3 ? (hasLongVowelHold ? 0.55 : 0.34) : (hasLongVowelHold ? 0.40 : 0.20);
    } else if (isParticle && !hasClauseEnd && !hasLongVowelHold) {
      // Gentle particle flow without collapsing below legible highlight time
      mult = 0.88;
    } else {
      if (hasLongVowelHold) mult *= 1.12;
      if (hasClauseEnd) mult *= 1.08;
      if (autoEnFlags[i] && base >= 1.5 && !isParenCall) mult *= 1.04;
    }
    return Math.max(0.25, smoothedBase * mult + tailAdd);
  });
  const totalMorae = rawBaseMorae.reduce((a, b) => a + b, 0) || safeTokens.length;

  // Allocate natural singing breath micro-pauses at punctuation, English hooks, and call-and-response transitions
  const avgSlot = span / safeTokens.length;
  const afterGaps = safeTokens.map((tok, idx) => {
    if (idx >= safeTokens.length - 1 || avgSlot < 0.24) return 0;
    const nxt = safeTokens[idx + 1] || '';
    if (/(?:\.{2,}|…|[!?])\s*$/.test(tok)) return Math.min(0.18, avgSlot * 0.26);
    if (/[,、;]\s*$/.test(tok)) return Math.min(0.13, avgSlot * 0.22);
    if (/\)\s*$/.test(tok) && !nxt.startsWith('(')) return Math.min(0.11, avgSlot * 0.20);
    if (!tok.startsWith('(') && nxt.startsWith('(')) return Math.min(0.10, avgSlot * 0.18);
    if (autoEnFlags[idx] !== autoEnFlags[idx + 1] && avgSlot >= 0.36) return Math.min(0.06, avgSlot * 0.12);
    return 0;
  });

  const maxPauseBudget = Math.max(0, span - safeTokens.length * 0.16) * 0.32;
  const rawGapSum = afterGaps.reduce((a, b) => a + b, 0);
  const gapScale = rawGapSum > maxPauseBudget && rawGapSum > 0 ? maxPauseBudget / rawGapSum : 1;
  const scaledGaps = afterGaps.map((g) => Number((g * gapScale).toFixed(3)));
  const totalGapTime = scaledGaps.reduce((a, b) => a + b, 0);

  // Only tighten trailing slack when cue clearly exceeds realistic slow-singing pace (> 0.365s/mora)
  // so normal & ballad lines highlight through their full sung duration instead of finishing early!
  const comfortableMaxSpan = Math.max(2.2, totalMorae * 0.365 + 0.35 + totalGapTime);
  const effectiveSpan =
    span > comfortableMaxSpan + 0.45 && span > 2.2
      ? Math.min(span, Math.max(span * 0.78, comfortableMaxSpan))
      : span;

  const vocalSpan = Math.max(0.05, effectiveSpan - totalGapTime);
  const avgWeightSec = vocalSpan / (weights.reduce((a, b) => a + b, 0) || safeTokens.length);
  const absMinDur = Math.min(0.11, (vocalSpan / safeTokens.length) * 0.65);

  // Compute bounded per-word durations via water-filling so no word is absurdly brief or stretched
  const wordFloors = weights.map((w) =>
    Math.min(avgSlot * 0.72, Math.max(absMinDur, w * Math.min(avgWeightSec * 0.65, 0.125)))
  );
  const wordCeils = weights.map((w, idx) =>
    idx === lastIdx
      ? Math.max(0.85, w * Math.max(0.42, avgWeightSec * 1.48))
      : Math.max(0.55, w * Math.max(0.36, avgWeightSec * 1.32))
  );

  const totalW = weights.reduce((acc, w) => acc + w, 0) || safeTokens.length;
  const durs = weights.map((w) => (w / totalW) * vocalSpan);
  for (let pass = 0; pass < 3; pass++) {
    let excess = 0;
    const freeIndices: number[] = [];
    for (let i = 0; i < durs.length; i++) {
      if (durs[i] < wordFloors[i]) {
        excess -= wordFloors[i] - durs[i];
        durs[i] = wordFloors[i];
      } else if (durs[i] > wordCeils[i]) {
        excess += durs[i] - wordCeils[i];
        durs[i] = wordCeils[i];
      } else {
        freeIndices.push(i);
      }
    }
    if (Math.abs(excess) < 0.005 || freeIndices.length === 0) break;
    const freeWeightSum = freeIndices.reduce((acc, idx) => acc + weights[idx], 0) || freeIndices.length;
    for (const idx of freeIndices) {
      durs[idx] = Math.max(wordFloors[idx], Math.min(wordCeils[idx], durs[idx] + excess * (weights[idx] / freeWeightSum)));
    }
  }
  const durSum = durs.reduce((a, b) => a + b, 0) || vocalSpan;
  const normScale = vocalSpan / durSum;

  let prevCursor = s;
  return safeTokens.map((tok, idx) => {
    const remainingMin = absMinDur * (safeTokens.length - 1 - idx);
    const rawStart = idx === 0 ? s : prevCursor;
    const rawDur = Math.max(absMinDur, durs[idx] * normScale);
    const maxAllowedEnd = Math.max(rawStart + absMinDur, s + effectiveSpan - remainingMin);

    const wEnd = idx === safeTokens.length - 1
      ? Math.min(e, Math.max(rawStart + absMinDur, s + effectiveSpan))
      : Math.min(maxAllowedEnd, Math.max(rawStart + absMinDur, rawStart + rawDur));

    const gapAfter = idx < safeTokens.length - 1 ? scaledGaps[idx] : 0;
    prevCursor = Math.min(s + effectiveSpan - remainingMin, wEnd + gapAfter);

    return {
      text: tok,
      startTime: Number(rawStart.toFixed(3)),
      endTime: Number(wEnd.toFixed(3)),
    };
  });
}


