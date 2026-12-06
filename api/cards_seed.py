"""Seed data and procedural human generator for TorchCode's living character gacha."""

from __future__ import annotations

import gzip
import hashlib
import json
from pathlib import Path
import random
from typing import Any

SEED_PATH = Path(__file__).resolve().parent / "seeds" / "human_seed.json.gz"

RARITY_STAR_CAPS: dict[str, int] = {
    "N": 2,
    "R": 3,
    "SR": 4,
    "SSR": 5,
    "UR": 6,
}

# Copies required to go from star s -> s + 1
STAR_UP_COSTS: list[int] = [1, 1, 2, 2, 3, 4]

# Stardust yielded when a duplicate overflows past max-star capacity
OVERFLOW_STARDUST: dict[str, int] = {
    "N": 5,
    "R": 15,
    "SR": 40,
    "SSR": 100,
    "UR": 250,
}

STARDUST_PER_TICKET = 100

# 12 inaugural Limited UR Humans (NEVER appear in standard packs; only Biweekly Limited or Weekend Rerun).
INAUGURAL_LIMITED_HEROES: list[dict[str, Any]] = [
    {
        "id": "lim_newton",
        "name": "艾萨克·牛顿",
        "name_en": "Isaac Newton",
        "role": "物理学家与数学家",
        "role_en": "Physicist & Mathematician",
        "title_badge": "万有引力先驱",
        "title_badge_en": "Architect of Gravity",
        "era_year": 1643,
        "death_year": 1727,
        "country": "GB",
        "place": "英国",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q935",
        "stats": [68, 188, 44, 186, 56, 74],
        "talents": ["微积分直觉", "光学分解", "自然哲学", "极限专注"],
        "hidden_talent": "天体力学统一",
        "relic": {
            "name": "伍尔索普青苹果",
            "name_en": "Woolsthorpe Apple",
            "theme": "apple_orchard",
            "accent": "#e05a47",
            "lore": "1666 年乡间果园的一声轻坠，把星辰运转与地面落体写进同一行公式。",
            "lore_en": "A quiet fall in 1666 orchard light that bound planetary orbits and falling fruit into one law.",
        },
        "stages": [
            {"age": 23, "year": 1666, "wish": "想趁乡间安静，把光、运动与落体的规律一次算透", "wish_en": "Use this quiet countryside year to solve light, motion, and gravity together", "mood": "orchard"},
            {"age": 44, "year": 1687, "wish": "希望《自然哲学的数学原理》能替宇宙立下清晰的刻度", "wish_en": "Hope Principia gives the cosmos a clear mathematical ruler", "mood": "study"},
            {"age": 80, "year": 1723, "wish": "不过像在海边拾贝的孩子，前面仍是未知的大海", "wish_en": "Still a child gathering smooth pebbles before an undiscovered ocean", "mood": "starlight"},
        ],
        "lore": {
            "secret": "为了验证人眼对光的感知，年轻的牛顿曾用钝针小心按压眼眶观察色环变化。",
            "secret_en": "To test optical perception, young Newton gently pressed a bodkin beside his eye to observe color rings.",
            "quote": "如果我看得更远，是因为站在巨人的肩上。",
            "quote_en": "If I have seen further, it is by standing on the shoulders of giants.",
        },
    },
    {
        "id": "lim_curie",
        "name": "玛丽·居里",
        "name_en": "Marie Curie",
        "role": "物理学家与化学家",
        "role_en": "Physicist & Chemist",
        "title_badge": "镭光探索者",
        "title_badge_en": "Bearer of Radium Light",
        "era_year": 1867,
        "death_year": 1934,
        "country": "PL",
        "place": "波兰",
        "region": "欧洲",
        "gender": 1,
        "qid": "Q7186",
        "stats": [72, 182, 58, 184, 71, 64],
        "talents": ["实验韧性", "放射化学", "精密测量", "无畏好奇"],
        "hidden_talent": "双诺贝尔桂冠",
        "relic": {
            "name": "幽蓝沥青铀瓶",
            "name_en": "Luminous Radium Vial",
            "theme": "radium_glow",
            "accent": "#4ee4d2",
            "lore": "漏雨棚屋的黑夜里，一抹微弱却执拗的蓝光，照开了原子核的大门。",
            "lore_en": "A stubborn blue glow inside a leaky Paris shed that unlocked the atomic nucleus.",
        },
        "stages": [
            {"age": 31, "year": 1898, "wish": "想从成吨矿渣里提炼出那一星真正发光的新元素", "wish_en": "Isolate that single luminous trace of a new element from tons of ore", "mood": "lab"},
            {"age": 44, "year": 1911, "wish": "愿科学发现属于全人类，而非某一张专利纸", "wish_en": "Let scientific discovery belong to humanity, not a patent", "mood": "dusk"},
            {"age": 55, "year": 1922, "wish": "希望移动 X 光车能多救下几位素未谋面的年轻人", "wish_en": "Hope our mobile X-ray units save more young lives", "mood": "starlight"},
        ],
        "lore": {
            "secret": "她放弃为镭提纯工艺申请专利，至今她的实验笔记仍需保存在铅盒中。",
            "secret_en": "She refused to patent radium isolation; her notebooks remain stored in lead-lined boxes.",
            "quote": "生活中没有什么可怕的东西，只有需要理解的东西。",
            "quote_en": "Nothing in life is to be feared, it is only to be understood.",
        },
    },
    {
        "id": "lim_turing",
        "name": "艾伦·图灵",
        "name_en": "Alan Turing",
        "role": "数学家与计算机先驱",
        "role_en": "Mathematician & CS Pioneer",
        "title_badge": "计算之父",
        "title_badge_en": "Father of Computing",
        "era_year": 1912,
        "death_year": 1954,
        "country": "GB",
        "place": "英国",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q7251",
        "stats": [92, 186, 46, 179, 64, 52],
        "talents": ["形式逻辑", "密码破译", "长跑耐力", "形态发生学"],
        "hidden_talent": "通用机抽象",
        "relic": {
            "name": "布莱切利密码转子",
            "name_en": "Bletchley Cipher Rotor",
            "theme": "enigma_rotor",
            "accent": "#f0a642",
            "lore": "咔哒作响的铜轮与纸带之间，现代计算与机器智能第一次有了脉搏。",
            "lore_en": "Between clicking brass rotors and paper tape, modern computation drew its first breath.",
        },
        "stages": [
            {"age": 24, "year": 1936, "wish": "想用一条无限纸带证明，什么问题是机械能算清的", "wish_en": "Use one simple paper tape to define what is computable", "mood": "study"},
            {"age": 29, "year": 1941, "wish": "必须在天亮前把今晚截获的电报密钥全部反推出来", "wish_en": "Crack tonight's intercepted cipher before dawn breaks", "mood": "dusk"},
            {"age": 38, "year": 1950, "wish": "想知道总有一天，机器是否也能像人一样思考与对话", "wish_en": "Wonder whether machines will one day truly think and converse", "mood": "starlight"},
        ],
        "lore": {
            "secret": "图灵是接近奥运选拔水平的马拉松跑者，常靠 40 公里长跑理清数学证明。",
            "secret_en": "Turing ran near-Olympic marathon times and often solved proofs mid-run.",
            "quote": "我们只能看到前方很短的一段路，但那里已经有太多值得去做的事。",
            "quote_en": "We can only see a short distance ahead, but we can see plenty there that needs to be done.",
        },
    },
    {
        "id": "lim_davinci",
        "name": "列奥纳多·达·芬奇",
        "name_en": "Leonardo da Vinci",
        "role": "艺术家与发明家",
        "role_en": "Polymath & Artist",
        "title_badge": "文艺复兴全才",
        "title_badge_en": "Renaissance Polymath",
        "era_year": 1452,
        "death_year": 1519,
        "country": "IT",
        "place": "意大利",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q762",
        "stats": [84, 185, 76, 188, 92, 82],
        "talents": ["空间透视", "解剖观察", "机械构思", "镜像书写"],
        "hidden_talent": "万物连结之眼",
        "relic": {
            "name": "左撇子镜像手稿",
            "name_en": "Mirror-Script Codex",
            "theme": "mirror_codex",
            "accent": "#d9a45b",
            "lore": "泛黄羊皮纸上密布飞鸟翼骨、水流漩涡与微笑阴影，页页都是未竟的未来。",
            "lore_en": "Parchment crowded with bird wings, water eddies, and unfinished futures written backwards.",
        },
        "stages": [
            {"age": 30, "year": 1482, "wish": "想造出一对真正能借风滑翔的木质羽翼", "wish_en": "Build wooden wings that truly catch the valley wind", "mood": "dusk"},
            {"age": 51, "year": 1503, "wish": "想用薄如烟雾的颜料，留住那一瞬捉摸不定的微笑", "wish_en": "Capture an elusive smile in layers thin as evening smoke", "mood": "study"},
            {"age": 65, "year": 1517, "wish": "趁手还稳，把河水漩涡和人类心脏的脉络都画完", "wish_en": "Finish sketching how river eddies mirror the human heart", "mood": "starlight"},
        ],
        "lore": {
            "secret": "他在市场看到笼中鸟时，常常买下来当场放飞，同时仔细观察它们的振翅角度。",
            "secret_en": "He often bought caged birds at market just to release them and study their wingbeats.",
            "quote": "学习永远不会使头脑疲惫。",
            "quote_en": "Learning never exhausts the mind.",
        },
    },
    {
        "id": "lim_einstein",
        "name": "阿尔伯特·爱因斯坦",
        "name_en": "Albert Einstein",
        "role": "理论物理学家",
        "role_en": "Theoretical Physicist",
        "title_badge": "时空行者",
        "title_badge_en": "Walker of Spacetime",
        "era_year": 1879,
        "death_year": 1955,
        "country": "DE",
        "place": "德国",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q937",
        "stats": [66, 189, 68, 190, 62, 78],
        "talents": ["思想实验", "抽象思维", "类比直觉", "小提琴即兴"],
        "hidden_talent": "广义协变洞察",
        "relic": {
            "name": "伯尔尼相对论怀表",
            "name_en": "Bern Clocktower Watch",
            "theme": "cosmic_watch",
            "accent": "#7c9bff",
            "lore": "当电车驶离伯尔尼钟楼，若速度追上光线，表盘的指针就会永远停在这一秒。",
            "lore_en": "A pocket watch tuned to the tram leaving Bern's clocktower at the speed of light.",
        },
        "stages": [
            {"age": 26, "year": 1905, "wish": "想在专利局下班后的夜里，把光速不变的秘密写给世界", "wish_en": "Write down the secret of invariant light speed after work at the patent office", "mood": "dusk"},
            {"age": 36, "year": 1915, "wish": "希望计算能说清，钟在不同引力下为什么走得不一样", "wish_en": "Explain through equations why clocks tick differently in gravity", "mood": "study"},
            {"age": 55, "year": 1934, "wish": "想在普林斯顿的林荫道散步，拉一曲安静的莫扎特", "wish_en": "Walk Princeton's quiet lanes and play a peaceful Mozart sonata", "mood": "starlight"},
        ],
        "lore": {
            "secret": "他五岁卧病在床时收到父亲送的一枚指南针，从此对“看不见的场”着迷一生。",
            "secret_en": "A pocket compass gifted by his father at age five sparked his lifelong awe of invisible fields.",
            "quote": "想象力比知识更重要。",
            "quote_en": "Imagination is more important than knowledge.",
        },
    },
    {
        "id": "lim_libai",
        "name": "李白",
        "name_en": "Li Bai",
        "role": "浪漫主义诗人",
        "role_en": "Tang Dynasty Poet",
        "title_badge": "青莲谪仙",
        "title_badge_en": "Banished Immortal of Verse",
        "era_year": 701,
        "death_year": 762,
        "country": "CN",
        "place": "中国",
        "region": "东亚",
        "gender": 0,
        "qid": "Q7071",
        "stats": [86, 174, 82, 187, 88, 70],
        "talents": ["即兴诗才", "剑术游侠", "豪情意象", "山川远游"],
        "hidden_talent": "银河落墨",
        "relic": {
            "name": "明月青莲酒壶",
            "name_en": "Moonlit Lotus Flagon",
            "theme": "moonlit_gourd",
            "accent": "#6ad3ff",
            "lore": "举杯邀得江上月，壶中晃出的不是酒，是盛唐三千丈飞流与白鹿青崖。",
            "lore_en": "Raise the flagon to the river moon—inside shimmers Tang poetry and mountain waterfalls.",
        },
        "stages": [
            {"age": 25, "year": 726, "wish": "仗剑去国辞亲远游，要看遍大江南北名山大川", "wish_en": "Set out with a sword to see every great river and mountain", "mood": "orchard"},
            {"age": 42, "year": 743, "wish": "长安春日好，愿把狂歌与明月都写进风里", "wish_en": "Pour bold songs and Chang'an moonlight into the spring wind", "mood": "dusk"},
            {"age": 58, "year": 759, "wish": "轻舟已过万重山，但求江风常伴自在行", "wish_en": "My light skiff has passed ten thousand peaks—may the river breeze stay free", "mood": "starlight"},
        ],
        "lore": {
            "secret": "李白极喜交友与漫游，一生足迹跨越今十八个省区，自称“酒中仙”。",
            "secret_en": "A tireless wanderer, Li Bai traveled across eighteen modern Chinese provinces composing spontaneously.",
            "quote": "长风破浪会有时，直挂云帆济沧海。",
            "quote_en": "A time will come to ride the wind and cleave the waves across the vast sea.",
        },
    },
    {
        "id": "lim_mozart",
        "name": "沃尔夫冈·阿马德乌斯·莫扎特",
        "name_en": "Wolfgang Amadeus Mozart",
        "role": "古典作曲家",
        "role_en": "Classical Composer",
        "title_badge": "天籁乐师",
        "title_badge_en": "Voice of Pure Melody",
        "era_year": 1756,
        "death_year": 1791,
        "country": "AT",
        "place": "奥地利",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q254",
        "stats": [54, 179, 74, 185, 76, 61],
        "talents": ["绝对音感", "脑内成谱", "和声直觉", "歌剧叙事"],
        "hidden_talent": "星空复调",
        "relic": {
            "name": "维也纳星辉乐谱",
            "name_en": "Vienna Starlight Score",
            "theme": "starlight_score",
            "accent": "#c084fc",
            "lore": "几乎没有涂改的手稿上，整首交响曲早已在他的脑海里如星河般一次奏响。",
            "lore_en": "Unrevised ink manuscripts—entire symphonies heard all at once inside his mind.",
        },
        "stages": [
            {"age": 14, "year": 1770, "wish": "听一遍教堂圣咏，回去就能把每个声部默写出来", "wish_en": "Hear the cathedral choir once and transcribe every voice from memory", "mood": "study"},
            {"age": 30, "year": 1786, "wish": "想让《费加罗的婚礼》把维也纳的剧院点亮整晚", "wish_en": "Light up Vienna's theater all night with The Marriage of Figaro", "mood": "dusk"},
            {"age": 35, "year": 1791, "wish": "哪怕时间不多，也想把最后这段旋律写得澄澈温柔", "wish_en": "Even with little time left, leave this final melody luminous and gentle", "mood": "starlight"},
        ],
        "lore": {
            "secret": "他十四岁在西斯廷教堂仅听一遍保密乐曲《求主垂怜》，当晚便凭记忆完整默写无误。",
            "secret_en": "At fourteen he transcribed the Vatican's guarded Miserere note-for-note after a single hearing.",
            "quote": "音乐不在音符里，而在音符之间的静默里。",
            "quote_en": "The music is not in the notes, but in the silence between.",
        },
    },
    {
        "id": "lim_hypatia",
        "name": "希帕蒂娅",
        "name_en": "Hypatia of Alexandria",
        "role": "数学家与天文学家",
        "role_en": "Mathematician & Astronomer",
        "title_badge": "亚历山大星者",
        "title_badge_en": "Stargazer of Alexandria",
        "era_year": 355,
        "death_year": 415,
        "country": "EG",
        "place": "埃及",
        "region": "北非",
        "gender": 1,
        "qid": "Q11903",
        "stats": [70, 176, 65, 172, 86, 48],
        "talents": ["圆锥曲线", "星盘制造", "公开讲学", "冷静思辨"],
        "hidden_talent": "不灭书院之火",
        "relic": {
            "name": "黄金平面星盘",
            "name_en": "Brass Astrolabe",
            "theme": "astrolabe_gold",
            "accent": "#f5c451",
            "lore": "地中海夜风里旋转的铜环，刻着圆锥曲线与南天星辰的古老坐标。",
            "lore_en": "Spinning brass rings in the Mediterranean night, etching conic sections across the stars.",
        },
        "stages": [
            {"age": 28, "year": 383, "wish": "想为学生造出更轻巧精准的星盘与比重计", "wish_en": "Craft a lighter, sharper astrolabe and hydrometer for my students", "mood": "study"},
            {"age": 45, "year": 400, "wish": "愿亚历山大的讲堂永远向所有追问真理的人敞开", "wish_en": "Keep Alexandria's lecture hall open to every seeker of truth", "mood": "dusk"},
            {"age": 58, "year": 413, "wish": "即便城邦喧嚣，也要守住理性思考的权利", "wish_en": "Guard the right to reason clearly even when the city grows loud", "mood": "starlight"},
        ],
        "lore": {
            "secret": "她不仅注释了丢番图与阿波罗尼奥斯的名著，还亲手指导学生制作天文星盘。",
            "secret_en": "Beyond editing Diophantus and Apollonius, she personally guided students in crafting astrolabes.",
            "quote": "保留思考的权利，因为即使想错了，也比根本不思考好得多。",
            "quote_en": "Reserve your right to think, for even to think wrongly is better than not to think at all.",
        },
    },
    {
        "id": "lim_feynman",
        "name": "理查德·费曼",
        "name_en": "Richard Feynman",
        "role": "量子物理学家",
        "role_en": "Quantum Physicist",
        "title_badge": "量子顽童",
        "title_badge_en": "Playful Quantum Mind",
        "era_year": 1918,
        "death_year": 1988,
        "country": "US",
        "place": "美国",
        "region": "美洲",
        "gender": 0,
        "qid": "Q39246",
        "stats": [82, 184, 88, 178, 78, 84],
        "talents": ["路径积分", "直觉教学", "邦戈节奏", "好奇顽心"],
        "hidden_talent": "费曼图化繁为简",
        "relic": {
            "name": "邦戈鼓与费曼图",
            "name_en": "Bongo & Feynman Diagrams",
            "theme": "quantum_bongo",
            "accent": "#fb7185",
            "lore": "涂满粒子折线的面包车与欢快鼓点——他证明了最深奥的物理也能像游戏一样快乐。",
            "lore_en": "A van painted with particle lines and bongo beats—proving deep physics can feel like play.",
        },
        "stages": [
            {"age": 24, "year": 1942, "wish": "想用最直观的“所有路径叠加”把量子力学重新讲明白", "wish_en": "Reimagine quantum mechanics as the sum over every possible path", "mood": "lab"},
            {"age": 45, "year": 1963, "wish": "希望这门本科物理课，能让每个学生重新爱上自然", "wish_en": "Make these undergraduate lectures spark fresh wonder for nature", "mood": "dusk"},
            {"age": 68, "year": 1986, "wish": "哪怕一小块冰水里的橡胶圈，也要当众把真相摆在桌上", "wish_en": "Drop one O-ring into ice water and put the plain truth on the table", "mood": "starlight"},
        ],
        "lore": {
            "secret": "在洛斯阿拉莫斯闲暇时，他靠研究密码锁漏洞打开了同事们几乎所有保险柜，留下幽默纸条。",
            "secret_en": "At Los Alamos he cracked colleagues' safes for fun, leaving playful notes inside.",
            "quote": "我无法创造的东西，我就没有真正理解它。",
            "quote_en": "What I cannot create, I do not understand.",
        },
    },
    {
        "id": "lim_shannon",
        "name": "克劳德·香农",
        "name_en": "Claude Shannon",
        "role": "信息论奠基人",
        "role_en": "Founder of Information Theory",
        "title_badge": "比特织梦者",
        "title_badge_en": "Weaver of Bits",
        "era_year": 1916,
        "death_year": 2001,
        "country": "US",
        "place": "美国",
        "region": "美洲",
        "gender": 0,
        "qid": "Q92760",
        "stats": [78, 185, 84, 174, 72, 86],
        "talents": ["布尔电路", "信息熵", "独轮车杂耍", "机械鼠迷宫"],
        "hidden_talent": "噪声信道极限",
        "relic": {
            "name": "忒修斯机械鼠与继电器",
            "name_en": "Theseus Maze Mouse & Relay",
            "theme": "relay_pulse",
            "accent": "#38bdf8",
            "lore": "一只会自己记住迷宫出口的铜制小老鼠，与 0 和 1 一起开启了整个数字文明。",
            "lore_en": "A brass mouse learning a maze alongside 0s and 1s—sparking the entire digital age.",
        },
        "stages": [
            {"age": 21, "year": 1937, "wish": "想证明古老的布尔代数刚好就是开关电路的母语", "wish_en": "Show that Boolean algebra is the native language of switching circuits", "mood": "lab"},
            {"age": 32, "year": 1948, "wish": "想用“比特”和“熵”给全世界的通信量出一个精确上限", "wish_en": "Measure every message on Earth with bits and entropy", "mood": "study"},
            {"age": 36, "year": 1952, "wish": "趁贝尔实验室走廊没人，骑着独轮车抛三个球兜一圈", "wish_en": "Juggle three balls on a unicycle down the Bell Labs hallway", "mood": "orchard"},
        ],
        "lore": {
            "secret": "香农造过一台“终极机器”：你拨开开关，盒子里伸出一只机械手把开关关掉再缩回去。",
            "secret_en": "Shannon built the 'Ultimate Machine': flip its switch on and a mechanical hand pops out to turn it back off.",
            "quote": "我只是好奇事情是怎么运作的，然后把它们做成好玩的小玩意。",
            "quote_en": "I just wondered how things were put together and built playful machines.",
        },
    },
    {
        "id": "lim_lovelace",
        "name": "阿达·洛芙莱斯",
        "name_en": "Ada Lovelace",
        "role": "数学家与算法先驱",
        "role_en": "Mathematician & First Programmer",
        "title_badge": "诗意科学先知",
        "title_badge_en": "Prophet of Poetical Science",
        "era_year": 1815,
        "death_year": 1852,
        "country": "GB",
        "place": "英国",
        "region": "欧洲",
        "gender": 1,
        "qid": "Q7259",
        "stats": [56, 180, 62, 176, 84, 58],
        "talents": ["符号编织", "算法推演", "诗意想象", "精密注释"],
        "hidden_talent": "超越算术的远见",
        "relic": {
            "name": "分析机穿孔卡片",
            "name_en": "Analytical Engine Punch Card",
            "theme": "punch_loom",
            "accent": "#e879f9",
            "lore": "如同提花机编织花朵与枝叶，穿孔卡片第一次编织出超越数字的符号与乐曲。",
            "lore_en": "Like a Jacquard loom weaving blossoms, punched cards first wove symbols beyond mere numbers.",
        },
        "stages": [
            {"age": 17, "year": 1833, "wish": "想看懂差分机齿轮背后藏着怎样的数学旋律", "wish_en": "Understand the mathematical music hidden inside the Difference Engine's gears", "mood": "study"},
            {"age": 27, "year": 1843, "wish": "希望这组伯努利数步骤能证明，机器未来也能谱写音乐", "wish_en": "Show through Bernoulli numbers that engines might one day compose music", "mood": "dusk"},
            {"age": 35, "year": 1850, "wish": "愿科学与想象力不必分家，称为“诗意科学”", "wish_en": "Unite logic and imagination under the name of poetical science", "mood": "starlight"},
        ],
        "lore": {
            "secret": "她为分析机撰写的注释篇幅是原论文的三倍，预言了通用计算机处理符号与艺术的可能。",
            "secret_en": "Her Notes tripled the original paper's length and foresaw general computing for music and symbols.",
            "quote": "分析机编织代数图样，正如提花机编织花朵与树叶。",
            "quote_en": "The Analytical Engine weaves algebraical patterns just as the Jacquard loom weaves flowers and leaves.",
        },
    },
    {
        "id": "lim_galileo",
        "name": "伽利略·伽利莱",
        "name_en": "Galileo Galilei",
        "role": "天文学家与物理学家",
        "role_en": "Astronomer & Physicist",
        "title_badge": "星穹望远者",
        "title_badge_en": "Watcher of Jupiter's Moons",
        "era_year": 1564,
        "death_year": 1642,
        "country": "IT",
        "place": "意大利",
        "region": "欧洲",
        "gender": 0,
        "qid": "Q307",
        "stats": [72, 183, 60, 184, 68, 66],
        "talents": ["光学磨镜", "斜面实验", "木星观测", "科学实证"],
        "hidden_talent": "星空信使",
        "relic": {
            "name": "帕多瓦折射望远镜",
            "name_en": "Padua Refracting Telescope",
            "theme": "star_telescope",
            "accent": "#60a5fa",
            "lore": "亲手打磨的镜片对准冬夜苍穹，木星身旁四颗微微颤动的亮点改写了人类宇宙观。",
            "lore_en": "Hand-ground lenses aimed at the winter sky—four tiny points around Jupiter rewrote the cosmos.",
        },
        "stages": [
            {"age": 25, "year": 1589, "wish": "想用铜球和斜面，把自由落体的时间一拍一拍量出来", "wish_en": "Measure falling motion beat by beat with bronze spheres on an inclined plane", "mood": "study"},
            {"age": 46, "year": 1610, "wish": "今晚天气晴朗，要把木星那四颗小卫星的轨迹画进《星际信使》", "wish_en": "Sketch Jupiter's four moons into Sidereus Nuncius under tonight's clear sky", "mood": "starlight"},
            {"age": 74, "year": 1638, "wish": "即使双眼渐暗，脑海里的实验依然清晰如昼", "wish_en": "Even as my sight fades, the experiments in my mind shine clear as noon", "mood": "dusk"},
        ],
        "lore": {
            "secret": "他亲手打磨镜片将望远镜放大倍数从 3 倍提升到 30 倍，并发现了月球环形山。",
            "secret_en": "He ground his own lenses up to 30x magnification, revealing craters on the Moon.",
            "quote": "宇宙这本大书，是用数学的语言写成的。",
            "quote_en": "The book of nature is written in the language of mathematics.",
        },
    },
]

LIMITED_QIDS = {item["qid"] for item in INAUGURAL_LIMITED_HEROES if item.get("qid")}

# Procedural generator pools for infinite ordinary humans (N / R / SR)
_PROC_REGIONS: list[dict[str, Any]] = [
    {
        "region": "东亚",
        "places": [("中国", "CN"), ("日本", "JP"), ("朝鲜半岛", "KR")],
        "surnames": ["林", "陈", "苏", "沈", "顾", "周", "叶", "宋", "白", "江", "许", "陆", "高桥", "佐藤", "清原", "金", "朴"],
        "given_m": ["明远", "清川", "景行", "子安", "知秋", "衡之", "书言", "长风", "彦博", "昭明", "悠介", "晴人", "俊宇"],
        "given_f": ["清晏", "疏影", "若宁", "知夏", "晚晴", "青梧", "思微", "素心", "书瑶", "念安", "结衣", "美咲", "智恩"],
    },
    {
        "region": "欧洲",
        "places": [("意大利", "IT"), ("法国", "FR"), ("英国", "GB"), ("德国", "DE"), ("希腊", "GR"), ("挪威", "NO")],
        "surnames": ["莫雷蒂", "杜邦", "哈珀", "韦伯", "卡特", "索伦森", "瓦伦丁", "贝克", "洛朗", "克莱因"],
        "given_m": ["卢卡", "朱利安", "亚瑟", "亨利", "菲利克斯", "奥利弗", "马库斯", "西奥", "埃里克", "尼古拉斯"],
        "given_f": ["克拉拉", "艾琳", "索菲", "艾玛", "莱娜", "伊里斯", "玛戈", "诺拉", "露西亚", "芙蕾雅"],
    },
    {
        "region": "美洲",
        "places": [("美国", "US"), ("墨西哥", "MX"), ("巴西", "BR"), ("加拿大", "CA"), ("秘鲁", "PE")],
        "surnames": ["里维拉", "席尔瓦", "布鲁克斯", "蒙托亚", "沃克", "门德斯", "帕克", "罗哈斯"],
        "given_m": ["马特奥", "莱奥", "丹尼尔", "塞缪尔", "加布里埃尔", "诺亚", "埃利亚斯"],
        "given_f": ["卡米拉", "玛雅", "瓦伦蒂娜", "汉娜", "露娜", "伊莎贝尔", "艾娃"],
    },
    {
        "region": "西亚",
        "places": [("波斯", "IR"), ("安纳托利亚", "TR"), ("美索不达米亚", "IQ"), ("黎凡特", "LB")],
        "surnames": ["法里德", "哈达德", "卡里米", "阿扎尔", "纳西尔", "塔里克"],
        "given_m": ["萨米", "奥马尔", "达乌德", "阿米尔", "尤素福", "拉希德"],
        "given_f": ["莱拉", "亚斯敏", "娜迪亚", "法蒂玛", "莎拉", "米娜"],
    },
    {
        "region": "南亚",
        "places": [("印度", "IN"), ("斯里兰卡", "LK"), ("尼泊尔", "NP")],
        "surnames": ["夏尔马", "帕特尔", "梅塔", "奈尔", "拉奥", "森"],
        "given_m": ["阿琼", "维克拉姆", "罗汉", "卡比尔", "德夫", "尼基尔"],
        "given_f": ["阿娜亚", "迪娅", "米拉", "卡维娅", "塔拉", "普丽娅"],
    },
    {
        "region": "非洲",
        "places": [("埃及", "EG"), ("摩洛哥", "MA"), ("埃塞俄比亚", "ET"), ("肯尼亚", "KE")],
        "surnames": ["门萨", "迪亚洛", "奥卡福", "贝克莱", "哈桑", "阿米努"],
        "given_m": ["科菲", "塔里克", "伊德里斯", "阿马尼", "达维特", "扎伊德"],
        "given_f": ["阿米娜", "扎拉", "尼亚", "萨菲娅", "哈娜", "阿达"],
    },
]

_ERA_ROLES: list[tuple[tuple[int, int], list[tuple[str, str, str]]]] = [
    ((-1800, -300), [
        ("陶匠", "Potter", "clay_wheel"),
        ("观星祭司", "Stargazer", "astrolabe_gold"),
        ("青铜铸工", "Bronze Smith", "anvil_spark"),
        ("抄写员", "Scribe", "ink_scroll"),
        ("商队向导", "Caravan Guide", "lantern_road"),
    ]),
    ((-299, 500), [
        ("石桥石匠", "Bridge Mason", "chisel_stone"),
        ("草药医师", "Herbalist", "herb_mortar"),
        ("港口水手", "Harbor Sailor", "compass_sea"),
        ("书卷校勘者", "Scroll Editor", "ink_scroll"),
        ("织锦匠人", "Silk Weaver", "punch_loom"),
    ]),
    ((501, 1500), [
        ("钟表学徒", "Clock Apprentice", "cosmic_watch"),
        ("制图师", "Cartographer", "compass_sea"),
        ("驿站信使", "Courier", "lantern_road"),
        ("木刻雕版师", "Woodblock Carver", "ink_scroll"),
        ("草药酿造者", "Apothecary", "herb_mortar"),
        ("游吟乐师", "Minstrel", "starlight_score"),
    ]),
    ((1501, 1900), [
        ("印刷排版工", "Typesetter", "ink_scroll"),
        ("天文台记录员", "Observatory Clerk", "star_telescope"),
        ("植物采风者", "Botanical Collector", "apple_orchard"),
        ("蒸汽机技师", "Steam Machinist", "enigma_rotor"),
        ("灯塔守望者", "Lighthouse Keeper", "compass_sea"),
        ("素描画师", "Sketch Artist", "mirror_codex"),
    ]),
    ((1901, 2026), [
        ("气象观测员", "Weather Observer", "star_telescope"),
        ("旧书店店主", "Bookshop Keeper", "ink_scroll"),
        ("声学调音师", "Acoustic Tuner", "starlight_score"),
        ("深海科考员", "Ocean Researcher", "compass_sea"),
        ("咖啡烘焙师", "Coffee Roaster", "lantern_road"),
        ("天文摄影师", "Astrophotographer", "star_telescope"),
        ("档案修复师", "Archivist", "mirror_codex"),
        ("轨道交通调度员", "Transit Dispatcher", "relay_pulse"),
    ]),
]

_WISHES: list[tuple[str, str]] = [
    ("希望今年秋天的第一场雨落下来时，屋檐不会再漏水", "Hope the eaves hold dry when autumn's first rain arrives"),
    ("想趁年轻走一趟没去过的海岸，听听那里的风声", "Walk an unfamiliar coastline while still young and listen to its wind"),
    ("盼着亲手做的这件器物，能比自己活得更久一点", "Hope the piece crafted by hand outlives its maker"),
    ("想把今晚看到的星图认真抄完，留给明早醒来的自己", "Finish copying tonight's star map for tomorrow morning"),
    ("希望远方的家人平安，来年春天能一起吃顿热饭", "Wish distant family peace and a warm meal together next spring"),
    ("想把门前那棵小树照顾好，等它长到能遮住半条街", "Tend the sapling by the door until it shades half the street"),
    ("想学会一首新曲子，在黄昏的广场上完整弹一遍", "Learn a new melody and play it through at dusk in the square"),
    ("希望能把心里那个奇怪的念头真的动手试一次", "Actually try building that strange idea sitting in my head"),
    ("愿手头这本翻旧的笔记，有一天也能帮到素未谋面的人", "Hope this worn notebook helps a stranger someday"),
    ("想在晴天早起半小时，看看整座城市刚醒来的样子", "Wake half an hour early on a clear day to watch the city stir"),
]

# Archetype-specific wishes for historical SR / SSR / UR figures so different people speak in distinct voices.
_ARCHETYPE_WISHES: dict[str, list[tuple[str, str]]] = {
    "ruler": [
        ("要让车同轨、书同文，使万里山河不再因割据而彼此隔绝", "Unite roads, script, and measures so distant lands no longer fracture"),
        ("想在史官落下最后一笔前，替这片疆土守住数代人的安稳", "Secure generations of peace before the chronicler lays down the brush"),
        ("深夜独览舆图时，总想看清百年之后谁还会走过这条大道", "Studying the map at midnight, wondering who will walk these roads a century hence"),
        ("愿法度明晰如尺，不因权贵喜怒而轻易偏斜", "Let the law stand clear as a ruler, unbent by favor or wrath"),
    ],
    "science": [
        ("想把实验台上的那丝微小偏差追到底，它往往藏着新定律的入口", "Chase that tiny anomaly on the bench—new laws always hide inside it"),
        ("愿黑板上的推导足够简明，让后来的年轻人一眼看清自然的秩序", "Keep the derivation clear enough that future students glimpse nature's order at once"),
        ("盼着下一次观测窗口放晴，亲手验证这套计算与天空是否吻合", "Hope for clear skies next observation window to test these equations against the heavens"),
        ("与其争辩谁对谁错，不如设计一个谁都无法反驳的干净实验", "Rather than argue, design one clean experiment nature itself must answer"),
    ],
    "math_cs": [
        ("想把这页繁复的证明再压缩三行，直到每个符号都像水晶般必然", "Trim this proof down until every symbol clicks with crystalline necessity"),
        ("总觉得看似毫无关联的两个结构之间，藏着一座尚未命名的桥", "Sense an unnamed bridge waiting between two seemingly unrelated structures"),
        ("希望能造出一台足够诚实的机器，替人承担枯燥的推演", "Build an honest machine to shoulder tedious calculation for humanity"),
        ("在草稿纸堆满桌面之前，找到那个让整个问题豁然开朗的不变量", "Find the invariant that makes the whole puzzle fall open before the desk overflows"),
    ],
    "literature": [
        ("想趁油灯还没燃尽，把今晚人群里掠过的那张面孔写进书页", "Catch that passing face from tonight's crowd in ink before the lamp burns low"),
        ("愿写下的句子经得起漫长岁月，百年后仍有人读到心头一震", "Write lines sturdy enough to still jolt a reader's heart a century later"),
        ("想把时代里那些没人替他们说话的普通人，认真留在纸上", "Keep ordinary people no chronicle mentions alive upon the page"),
        ("好句子从不是编出来的，只是在漫长沉默后终于听清了它的声音", "True sentences are not invented—they are overheard after long silence"),
    ],
    "music": [
        ("想把雨点敲在窗棂上的节拍，写成下一首乐章里最轻的过门", "Turn tonight's rain on the windowpane into the gentlest bridge of the next movement"),
        ("排练厅熄灯之后，脑海里还有一段和声不肯散去", "Long after the hall lights dim, one unresolved harmony keeps echoing"),
        ("愿这首曲子不必靠言语翻译，在任何国度都能让人安静片刻", "Compose a melody needing no translation to quiet a room anywhere on earth"),
        ("想把悲伤与欢喜编进同一条旋律里，让听者自己决定落泪还是微笑", "Weave grief and joy into one phrase and let the listener choose tears or a smile"),
    ],
    "art": [
        ("天光每过十分钟就变一次色温，想抢在日落前抓住这层阴影", "Daylight shifts every ten minutes—capture that shadow before sunset"),
        ("想把石头里原本就沉睡着的姿态，一凿一凿温柔地请出来", "Free the figure already sleeping inside the marble, one careful chisel stroke at a time"),
        ("愿这座建筑在风雨里站立数百年，仍能让走过的人抬头驻足", "Shape stone and light so passersby still pause and look up centuries from now"),
        ("不想只画眼睛看到的轮廓，更想画出空气在光线里颤动的样子", "Paint not merely outlines, but the way air trembles inside living light"),
    ],
    "philosophy": [
        ("想在集市和书院里多问几个看似天真的问题，把习以为常敲出裂纹", "Ask simple questions in the square until unexamined habits crack open"),
        ("愿人们学会独立思辨，不再盲从任何宏大却空洞的口号", "Hope people learn to think for themselves rather than echo loud slogans"),
        ("比起给出标准答案，更想教会学生如何提出真正值得追问的问题", "Rather than hand out answers, teach students which questions deserve a lifetime"),
        ("在众声喧哗的年代，替理性与良知留一盏不灭的案头灯", "Keep one steady desk lamp burning for reason and conscience in noisy times"),
    ],
    "sport": [
        ("想把每一次起跑、转身和触球练到肌肉比大脑更快做出反应", "Drill every stride and touch until muscle memory outruns hesitation"),
        ("终场哨响之前，哪怕只剩最后三秒也要全力冲向那个落点", "Until the final whistle, sprint for every last ball as if three seconds remain"),
        ("胜负终会翻篇，但把人类身体极限再往前推一厘米的感觉无可替代", "Scores fade, yet pushing human limits one centimeter further stays forever"),
        ("希望看台上某个第一次看比赛的孩子，今天也能爱上这份纯粹的奔跑", "Hope some child watching in the stands today falls in love with pure motion"),
    ],
    "explorer": [
        ("海图边缘画着未知怪兽的地方，恰恰是最想去亲眼看看的海岸", "The blank margin where old maps draw monsters is the coast I most want to see"),
        ("想记下每一股季风与洋流的脾气，让后来者的船少走弯路", "Chart every trade wind and current so later ships sail home safely"),
        ("越过前面那道山脊之后，不知道会遇见怎样的语言与炊烟", "Wonder what languages and hearth-smoke await beyond that next ridge"),
        ("指南针偶尔会摇摆，但只要抬头认得星辰，就不会真正迷路", "Compasses wobble, yet anyone who knows the stars is never truly lost"),
    ],
    "medicine": [
        ("想搞清这场疫病究竟藏在哪一滴水、哪一缕风里，把无名恐惧变成可治之症", "Trace this fever to its hidden root and turn nameless dread into a cure"),
        ("显微镜下最微小的细胞，往往握着拯救成千上万人生命的钥匙", "The tiniest cell beneath the lens can hold the key to saving thousands"),
        ("愿医术不只服务宫廷与富室，也能照亮最偏远村落的病榻", "Let medicine reach distant village bedsides, not only palace halls"),
        ("认真记录每一株草木与每一份病例，时间会把零散线索连成答案", "Record every specimen and patient patiently; time connects scattered clues"),
    ],
    "cinema": [
        ("想把摄影机对准一闪而过的眼神，那里比整页台词都诚实", "Point the lens at one fleeting glance—it speaks truer than a page of dialogue"),
        ("灯光暗下、银幕亮起的那两小时里，愿观众得以短暂活过另一段人生", "In two dark hours of cinema, let strangers briefly live another human life"),
        ("反复排练同一场戏十遍，只为等那一瞬真正忘记镜头的自然流露", "Rehearse a scene ten times just to catch the moment everyone forgets the camera"),
        ("好故事像一面温柔的镜子，让人在笑声里认出自己", "A good story is a gentle mirror where laughter lets us recognize ourselves"),
    ],
    "military": [
        ("兵法最难的从来不是奇谋险招，而是算清粮草、地形与人心", "Strategy is less about daring tricks than honestly weighing terrain, supply, and morale"),
        ("愿每一次出征都能更快换来长久和平，让士兵早日解甲归田", "May every campaign end swiftly enough for soldiers to return to their fields"),
        ("在风雪压境的夜晚巡营，比任何战功更重要的是让全军知道主帅未眠", "Walking the camp in snow matters more than glory—showing the ranks you stand awake"),
        ("真正的胜算往往在交锋之前就已决定，冷静比勇猛更稀缺", "Victories are decided before steel meets steel; calm judgment is rarer than courage"),
    ],
    "history_econ": [
        ("想拂去尘封卷宗上的灰土，听清几百年前普通账本里藏着的风云", "Brush dust off old ledgers to hear the storms hidden inside ordinary numbers"),
        ("历史从不简单重复，却总在相似的路口押着相似的韵脚", "History never repeats verbatim, yet rhymes at familiar crossroads"),
        ("愿这套制度设计能兼顾效率与公平，让劳动者不必在动荡里失去尊严", "Design institutions balancing efficiency and dignity when markets turn turbulent"),
        ("写史者当秉笔直书，既记盛世华章，也不隐讳暗夜里的教训", "A chronicler must write straight—recording bright eras without hiding the shadows"),
    ],
}

# Bespoke lines for iconic historical legends in the standard pool
_BESPOKE_HISTORICAL_TEXT: dict[str, tuple[list[tuple[str, str]], str, str]] = {
    "嬴政": (
        [
            ("既已扫平六合，当统一度量衡与文字，让天下不再四分五裂", "Having united the realm, standardize script and weights so the land endures as one"),
            ("站在咸阳宫高台望向关东，想知道千年之后后人如何评说大秦", "Looking east from Xianyang Palace, wondering how a thousand years hence will judge Qin"),
            ("驰道直通四海，愿这条由无数石砖铺就的路，能把南北烟火连成一体", "May these imperial highways bind distant provinces into one living realm"),
        ],
        "中国首位称皇帝的统一王朝缔造者，推行郡县制、书同文、车同轨，奠定两千余年大一统格局。",
        "First Emperor of a unified China, standardizing script, currency, roads, and governance across the empire.",
    ),
    "利昂内尔·梅西": (
        [
            ("脚下碰到皮球的那一刻，世界就安静下来，只剩草皮与队友跑动的节奏", "The instant the ball meets my boot, the stadium hushes to grass and passing lanes"),
            ("从罗萨里奥的街头一路踢到世界之巅，始终只想把下一脚传球做到完美", "From Rosario's streets to the world summit, still chasing the next clean pass"),
            ("奖杯会留在陈列室，而绿茵场上和队友并肩冲刺的夜晚会记一辈子", "Trophies sit in cabinets; sprinting alongside teammates under floodlights lasts forever"),
        ],
        "以极致的低重心盘带、视野与组织创造力闻名足坛，完成俱乐部与国家队全满贯的传奇球员。",
        "Legendary footballer celebrated for peerless dribbling, vision, and playmaking from Rosario to World Cup glory.",
    ),
    "欧内斯特·海明威": (
        [
            ("清晨站着写完五百个绝不掺水的词，把最深的情感藏在水面以下的冰山里", "Write five hundred true words standing at dawn, leaving seven-eighths beneath the water"),
            ("想去墨西哥湾的深蓝洋流里再等一条大鱼，看看人究竟能坚持到哪一步", "Drift back into the Gulf Stream to test how far human endurance truly reaches"),
            ("战争、风暴与孤独都会留下伤痕，但人可以被毁灭，却不能被打败", "Storms leave scars, yet a human being can be destroyed and still not defeated"),
        ],
        "以克制凌厉的“冰山理论”文风重塑现代小说，凭借《老人与海》获诺贝尔文学奖。",
        "Reshaped modern prose with his stark iceberg style and won the Nobel Prize for The Old Man and the Sea.",
    ),
    "尼尔斯·玻尔": (
        [
            ("如果量子跃迁听起来违背直觉，那说明大自然比我们的日常想象更奇妙", "If quantum leaps offend intuition, nature is simply richer than everyday habit"),
            ("想在哥本哈根的研究所里留一张永远欢迎争论的圆桌，真理在碰撞里越辩越明", "Keep a Copenhagen table open for fearless debate—clarity arrives through collision"),
            ("互补性不只属于波与粒子，也是人类理解复杂世界的一面明镜", "Complementarity belongs not only to waves and particles, but to how minds grasp reality"),
        ],
        "量子力学哥本哈根学派灵魂人物，提出原子跃迁模型，并与爱因斯坦展开影响深远的世纪论战。",
        "Architect of the atomic quantum model and heart of the Copenhagen school's legendary physics debates.",
    ),
    "卡尔·林奈": (
        [
            ("想给地球上每一株草木、每一只飞虫都安上一个全世界通用的清晰名字", "Give every plant and insect on earth one clear, universal Latin name"),
            ("在乌普萨拉的植物园里细数花蕊，秩序就藏在最不起眼的叶片脉络中", "Counting stamens in Uppsala's garden—order hides inside the humblest leaf vein"),
            ("如果不先学会辨认万物的名字，人类对自然的认知就终究是一团迷雾", "Without naming the living world clearly, our knowledge of nature stays lost in fog"),
        ],
        "创立现代生物双名法分类体系，让全球博物学者第一次拥有了共同的生命词典。",
        "Founded modern binomial nomenclature, giving naturalists worldwide a shared dictionary of life.",
    ),
    "孔子": (
        [
            ("有教无类，只要带着一颗真心想学，不论出身贫富都可入我门下", "Teach without class barriers—anyone who comes eager to learn is welcome"),
            ("周游列国虽屡屡碰壁，仍愿守住礼乐与仁心，待后世知音", "Though turned away across states, keep benevolence and learning lit for future ears"),
            ("三人行必有我师，把每天的细微自省当作一生的修行", "Among any three companions lies a teacher; make daily reflection a lifelong craft"),
        ],
        "春秋时期思想家与教育家，开创私学传统，其仁礼思想深刻塑造东亚文明。",
        "Spring and Autumn philosopher and educator whose ethics of benevolence shaped East Asian civilization.",
    ),
    "亚里士多德": (
        [
            ("在吕克昂的林荫廊下边散步边发问，把逻辑、伦理与自然万物逐一归类", "Walk the Lyceum colonnade asking how logic, ethics, and nature fit together"),
            ("吾爱吾师，吾更爱真理——一切学问都从敢于独立追问开始", "Plato is dear, yet truth is dearer still—all inquiry begins with honest questioning"),
            ("幸福不是转瞬即逝的情绪，而是把理性与美德活成一种长久习惯", "Flourishing is not a fleeting mood, but excellence practiced as a steady habit"),
        ],
        "古希腊百科全书式哲学家，奠基形式逻辑、政治学与自然哲学传统。",
        "Encyclopedic Greek philosopher who laid foundations for formal logic, biology, ethics, and politics.",
    ),
    "威廉·莎士比亚": (
        [
            ("想在泰晤士河畔的木质剧场里，把人性的野心、爱恋与荒诞演给满堂观众看", "Stage human ambition, folly, and love in a wooden theater beside the Thames"),
            ("全世界的舞台都在日夜开演，每个普通人都有属于自己的独白时刻", "All the world is a stage, and every soul holds a soliloquy worth hearing"),
            ("趁台下掌声未落，把下一幕悲喜交织的台词再打磨得更锋利些", "Before the applause fades, sharpen the next scene's wit and heartbreak"),
        ],
        "文艺复兴时期剧作家与诗人，以三十余部戏剧与十四行诗塑造了英语文学的巅峰。",
        "Renaissance playwright and poet whose plays and sonnets became a cornerstone of world literature.",
    ),
    "路德维希·范·贝多芬": (
        [
            ("即便世界渐渐失去声音，我仍要在心中听见最磅礴的雷鸣与欢呼", "Even as the outer world grows silent, hear thunder and joy surging within"),
            ("想把命运叩门的重音，写成穿过长夜、最终奔向星海的交响曲", "Turn fate's heavy knock into a symphony breaking from dark night into starlight"),
            ("痛苦会迫使人弯腰，但音乐能替灵魂重新挺直脊梁", "Suffering bends the body, yet music lifts the human spirit upright again"),
        ],
        "在失聪困境中创作出《第九交响曲》等不朽杰作，架起古典与浪漫主义音乐的桥梁。",
        "Composed immortal symphonies even after losing his hearing, bridging Classical form and Romantic fire.",
    ),
}


def _classify_role_archetype(role: str) -> str:
    r = role.lower()
    if any(k in r for k in ("皇帝", "国王", "君主", "女王", "法老", "执政", "总统", "首相", "政治", "领袖", "大帝", "天皇", "苏丹", "政治家", "外交")):
        return "ruler"
    if any(k in r for k in ("物理", "天文", "宇宙", "化学", "科学", "地质", "气象")):
        return "science"
    if any(k in r for k in ("数学", "计算", "编程", "逻辑", "密码", "统计", "工程", "发明", "科技")):
        return "math_cs"
    if any(k in r for k in ("诗", "作家", "小说", "文学", "剧作", "编剧", "记者", "散文")):
        return "literature"
    if any(k in r for k in ("音乐", "作曲", "歌手", "钢琴", "小提琴", "指挥", "乐手", "歌剧")):
        return "music"
    if any(k in r for k in ("画", "艺术", "雕塑", "建筑", "摄影", "设计", "书法")):
        return "art"
    if any(k in r for k in ("哲学", "思想", "教育", "学者", "神学", "宗教", "伦理", "心理")):
        return "philosophy"
    if any(k in r for k in ("运动", "足球", "篮球", "网球", "田径", "短跑", "拳击", "体操", "赛车", "棋手", "游泳")):
        return "sport"
    if any(k in r for k in ("航海", "探险", "宇航", "飞行", "旅行", "地理")):
        return "explorer"
    if any(k in r for k in ("医", "生物", "植物", "博物", "解剖", "遗传", "药")):
        return "medicine"
    if any(k in r for k in ("演员", "导演", "电影", "戏剧", "舞者", "喜剧")):
        return "cinema"
    if any(k in r for k in ("将军", "军事", "统帅", "将领", "骑士", "武士", "海军")):
        return "military"
    if any(k in r for k in ("历史", "经济", "法律", "律师", "法官", "社会", "商业", "企业")):
        return "history_econ"
    return "philosophy"


def craft_historical_persona_text(
    name: str,
    name_en: str,
    role: str,
    place: str,
    era_year: int,
    rarity: str,
    rng: random.Random,
) -> tuple[list[tuple[str, str]], str, str]:
    """Return (3 stage wishes, secret_zh, secret_en) tailored to the person's rarity, role, era, and identity."""
    if name in _BESPOKE_HISTORICAL_TEXT:
        wishes, sec_zh, sec_en = _BESPOKE_HISTORICAL_TEXT[name]
        return wishes, sec_zh, sec_en

    if rarity in ("N", "R"):
        wishes = rng.sample(_WISHES, 3)
        era_str = f"公元前 {abs(era_year)} 年" if era_year < 0 else f"公元 {era_year} 年"
        sec_zh = f"活跃于{era_str}前后的{place}{role}，在普通而真实的岁月中留下自己的坐标。"
        sec_en = f"A {role} born around {era_year} in {place or 'history'}, leaving a quiet human mark."
        return wishes, sec_zh, sec_en

    archetype = _classify_role_archetype(role)
    bank = _ARCHETYPE_WISHES.get(archetype, _ARCHETYPE_WISHES["philosophy"])
    picked = rng.sample(bank, min(3, len(bank)))
    while len(picked) < 3:
        picked.append(rng.choice(_WISHES))

    era_str = f"公元前 {abs(era_year)} 年" if era_year < 0 else f"公元 {era_year} 年"
    place_tag = f"{place}的" if place else ""
    if rarity == "UR":
        sec_zh = f"生于{era_str}、来自{place or '历史深处'}的传奇{role}，其思想与作品跨越数个世代，至今仍在回响。"
        sec_en = f"A legendary {role} born around {era_year} in {place or 'history'}, whose legacy still echoes across generations."
    elif rarity == "SSR":
        sec_zh = f"活跃于{era_str}的{place_tag}杰出{role}，在所处领域开辟了极具辨识度的新坐标。"
        sec_en = f"A celebrated {role} of {era_year} from {place or 'world history'}, remembered for shaping their craft."
    else:
        sec_zh = f"生于{era_str}的{place_tag}{role}，以独特视角与执着在历史卷轴中刻下姓名。"
        sec_en = f"A noted {role} from {place or 'history'} around {era_year}, remembered for dedication to their craft."
    return picked, sec_zh, sec_en

_TALENT_POOL: list[str] = [
    "耐心", "细心", "空间记忆", "节奏感", "好奇心", "手稳", "观察力",
    "讲故事", "方向感", "冷静", "同理心", "色彩辨识", "毅力", "专注力",
    "想象力", "适应力", "规律学习", "语言习得", "条理性", "抗压力",
]

_CLASS_RELICS: dict[str, tuple[str, str, str]] = {
    "clay_wheel": ("素陶转盘", "Earthen Wheel", "#d49b6a"),
    "astrolabe_gold": ("青铜小星盘", "Pocket Astrolabe", "#f5c451"),
    "anvil_spark": ("星火锤印", "Ember Hammer", "#f97316"),
    "ink_scroll": ("手抄青墨卷", "Ink-Stained Scroll", "#60a5fa"),
    "lantern_road": ("旅人暖风灯", "Wayfarer Lantern", "#f0a642"),
    "chisel_stone": ("石匠刻凿", "Mason's Chisel", "#94a3b8"),
    "herb_mortar": ("草木研钵", "Botanical Mortar", "#4ade80"),
    "compass_sea": ("黄铜六分仪", "Brass Sextant", "#38bdf8"),
    "punch_loom": ("星纹梭子", "Pattern Shuttle", "#e879f9"),
    "cosmic_watch": ("黄铜怀表", "Brass Pocket Watch", "#7c9bff"),
    "starlight_score": ("旧琴谱夹", "Worn Music Folio", "#c084fc"),
    "star_telescope": ("夜空单筒镜", "Night Glass", "#60a5fa"),
    "apple_orchard": ("标本压花册", "Pressed Herbarium", "#4ade80"),
    "enigma_rotor": ("精密黄铜齿轮", "Precision Gear", "#f0a642"),
    "mirror_codex": ("炭笔速写本", "Charcoal Sketchbook", "#d9a45b"),
    "relay_pulse": ("信号脉冲灯", "Signal Lamp", "#38bdf8"),
}


def load_historical_seed_rows() -> list[dict[str, Any]]:
    """Load the compressed Pantheon 2.0 historical seed (excluding inaugural limited QIDs)."""
    if not SEED_PATH.exists():
        return []
    with gzip.open(SEED_PATH, "rb") as gz:
        payload = json.loads(gz.read().decode("utf-8"))
    rows = payload.get("rows", [])
    return [row for row in rows if row.get("q") not in LIMITED_QIDS]


def rank_to_rarity(rank: int) -> str:
    if rank < 90:
        return "UR"
    if rank < 360:
        return "SSR"
    if rank < 1050:
        return "SR"
    return "R"


def _seed_int(seed_text: str) -> int:
    return int(hashlib.sha256(seed_text.encode("utf-8")).hexdigest()[:12], 16)


def build_historical_entity(row: dict[str, Any]) -> dict[str, Any]:
    """Convert a compact historical seed row into a full card_entities record."""
    rid = f"hist_{row['id']}"
    rarity = rank_to_rarity(int(row.get("rk", 9999)))
    rng = random.Random(_seed_int(rid))
    by = int(row.get("by", 1800))
    dy = row.get("dy")
    dy_int = int(dy) if dy is not None else min(2025, by + rng.randint(52, 84))
    lifespan = max(18, min(105, dy_int - by))

    base_floor = {"R": 48, "SR": 62, "SSR": 74, "UR": 86}[rarity]
    peak_bonus = {"R": 22, "SR": 38, "SSR": 65, "UR": 92}[rarity]
    stats = [rng.randint(base_floor - 10, base_floor + 28) for _ in range(6)]
    spike_1, spike_2 = rng.sample(range(6), 2)
    stats[spike_1] = min(192, stats[spike_1] + peak_bonus)
    stats[spike_2] = min(180, stats[spike_2] + int(peak_bonus * 0.7))

    talents = list(row.get("t") or [])
    while len(talents) < 4:
        cand = rng.choice(_TALENT_POOL)
        if cand not in talents:
            talents.append(cand)
    hidden_talent = talents[0] + "·登峰" if rarity in ("SSR", "UR") else rng.choice(_TALENT_POOL)

    role = str(row.get("r") or "历史人物")
    theme = _guess_theme_from_role(role)
    relic_zh, relic_en, accent = _CLASS_RELICS.get(theme, ("时光手札", "Chronicle Note", "#f0a642"))
    name = str(row.get("n") or "无名氏")
    name_en = str(row.get("en") or name)

    age1 = max(16, min(lifespan - 2, int(lifespan * 0.38)))
    age2 = max(age1 + 4, min(lifespan - 1, int(lifespan * 0.68)))
    age3 = max(age2 + 2, min(lifespan, int(lifespan * 0.88)))
    place = str(row.get("p") or "地球")
    (w1, w2, w3), secret_zh, secret_en = craft_historical_persona_text(
        name, name_en, role, place, by, rarity, rng
    )

    stages = [
        {"age": age1, "year": by + age1, "wish": w1[0], "wish_en": w1[1], "mood": "orchard"},
        {"age": age2, "year": by + age2, "wish": w2[0], "wish_en": w2[1], "mood": "dusk"},
        {"age": age3, "year": by + age3, "wish": w3[0], "wish_en": w3[1], "mood": "starlight"},
    ]

    return {
        "id": rid,
        "name": name,
        "name_en": name_en,
        "role": role,
        "role_en": role,
        "title_badge": f"{row.get('rg') or '世界'} · {role}",
        "title_badge_en": f"{row.get('rg') or 'World'} · {role}",
        "era_year": by,
        "death_year": dy_int,
        "country": str(row.get("c") or ""),
        "place": place,
        "region": str(row.get("rg") or "其他"),
        "gender": int(row.get("f") or 0),
        "qid": str(row.get("q") or ""),
        "rarity": rarity,
        "is_limited": 0,
        "limited_batch": 0,
        "stats": stats,
        "talents": talents[:4],
        "hidden_talent": hidden_talent,
        "relic": {
            "name": f"{name.split('·')[-1]}的{relic_zh}",
            "name_en": f"{name_en}'s {relic_en}",
            "theme": theme,
            "accent": accent,
            "lore": f"陪伴{name}度过{role}生涯的随身旧物，沉淀着那个年代的温度。",
            "lore_en": f"A personal keepsake carried through {name_en}'s years as a {role}.",
        },
        "stages": stages,
        "lore": {
            "secret": secret_zh,
            "secret_en": secret_en,
            "quote": w2[0],
            "quote_en": w2[1],
        },
        "visual_seed": _seed_int(rid),
        "source": "pantheon_seed",
    }


def _guess_theme_from_role(role: str) -> str:
    if any(k in role for k in ("物理", "天文", "星", "宇宙")):
        return "star_telescope"
    if any(k in role for k in ("数学", "逻辑", "计算", "工程", "发明", "科学")):
        return "enigma_rotor"
    if any(k in role for k in ("诗", "作家", "文学", "历史", "哲学", "思想")):
        return "ink_scroll"
    if any(k in role for k in ("画", "艺术", "建筑", "雕塑")):
        return "mirror_codex"
    if any(k in role for k in ("音乐", "作曲", "歌", "乐")):
        return "starlight_score"
    if any(k in role for k in ("医", "生物", "植物", "化学")):
        return "herb_mortar"
    if any(k in role for k in ("航海", "探险", "旅行")):
        return "compass_sea"
    return "lantern_road"


def generate_procedural_human(
    rarity: str,
    rng: random.Random,
    *,
    region_filter: str | None = None,
    year_range: tuple[int, int] | None = None,
) -> dict[str, Any]:
    """Generate a vivid ordinary human card (N / R / SR) on the fly."""
    region_pool = [r for r in _PROC_REGIONS if not region_filter or r["region"] == region_filter]
    if not region_pool:
        region_pool = _PROC_REGIONS
    reg = rng.choice(region_pool)
    place, country = rng.choice(reg["places"])
    gender = rng.randint(0, 1)
    surname = rng.choice(reg["surnames"])
    given = rng.choice(reg["given_f"] if gender == 1 else reg["given_m"])
    if reg["region"] == "东亚":
        name = f"{surname}{given}"
    else:
        name = f"{given}·{surname}"

    if year_range:
        lo, hi = year_range
        era_year = rng.randint(lo, hi)
    else:
        era_year = rng.choice([
            rng.randint(-1200, -100),
            rng.randint(-99, 500),
            rng.randint(501, 1500),
            rng.randint(1501, 1900),
            rng.randint(1901, 2005),
        ])

    roles_for_era = _ERA_ROLES[-1][1]
    for (lo, hi), role_list in _ERA_ROLES:
        if lo <= era_year <= hi:
            roles_for_era = role_list
            break
    role, role_en, theme = rng.choice(roles_for_era)

    lifespan = rng.randint(46, 89)
    death_year = min(2026, era_year + lifespan)
    age_now = rng.randint(16, max(18, min(lifespan - 2, 72)))

    base = {"N": 42, "R": 54, "SR": 68}.get(rarity, 45)
    spread = {"N": 28, "R": 36, "SR": 48}.get(rarity, 30)
    stats = [max(18, min(140, rng.randint(base - 12, base + spread))) for _ in range(6)]
    if rarity in ("R", "SR"):
        best_idx = rng.randrange(6)
        stats[best_idx] = min(148, stats[best_idx] + (18 if rarity == "R" else 34))

    talents = rng.sample(_TALENT_POOL, 4)
    w1, w2 = rng.sample(_WISHES, 2)
    relic_zh, relic_en, accent = _CLASS_RELICS.get(theme, ("旧日怀物", "Old Keepsake", "#d9a45b"))

    # Use deterministic key bucketed by identity signature so duplicates can occasionally stack & star up!
    bucket_seed = rng.randint(1, 240 if rarity == "N" else 160 if rarity == "R" else 90)
    serial = f"{rng.randint(1000000000, 9999999999)}"
    entity_id = f"proc_{rarity.lower()}_{country.lower()}_{theme}_{bucket_seed}"

    return {
        "id": entity_id,
        "serial": serial,
        "name": name,
        "name_en": f"{name} ({role_en})",
        "role": role,
        "role_en": role_en,
        "title_badge": f"{place} · {role}",
        "title_badge_en": f"{place} · {role_en}",
        "era_year": era_year,
        "death_year": death_year,
        "country": country,
        "place": place,
        "region": reg["region"],
        "gender": gender,
        "qid": "",
        "rarity": rarity,
        "is_limited": 0,
        "limited_batch": 0,
        "stats": stats,
        "talents": talents[:3],
        "hidden_talent": talents[3],
        "relic": {
            "name": relic_zh,
            "name_en": relic_en,
            "theme": theme,
            "accent": accent,
            "lore": f"一位普通{role}随身珍藏多年的器物，在暗夜里也有自己的微光。",
            "lore_en": f"A cherished tool of an everyday {role_en}, glowing softly in the quiet dark.",
        },
        "stages": [
            {"age": age_now, "year": era_year + age_now, "wish": w1[0], "wish_en": w1[1], "mood": "orchard"},
            {"age": min(lifespan - 1, age_now + 18), "year": era_year + min(lifespan - 1, age_now + 18), "wish": w2[0], "wish_en": w2[1], "mood": "starlight"},
        ],
        "lore": {
            "secret": f"公元 {era_year} 年生于{place}，在平凡岁月里默默做好自己的{role}。",
            "secret_en": f"Born around {era_year} in {place}, quietly living out their craft as a {role_en}.",
            "quote": w1[0],
            "quote_en": w1[1],
        },
        "visual_seed": _seed_int(entity_id),
        "source": "procedural",
    }
