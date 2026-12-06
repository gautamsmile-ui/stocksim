/** Short, kid-friendly investing lessons, each with one quiz question. */
export interface Lesson {
  id: string;
  emoji: string;
  title: string;
  body: string[];
  quiz: { q: string; options: string[]; answer: number; why: string };
}

export const LESSONS: Lesson[] = [
  {
    id: "stock",
    emoji: "🍕",
    title: "What is a stock?",
    body: [
      "Imagine a company is a giant pizza. A share (also called a stock) is one slice of that pizza.",
      "When you buy a share of a company like TCS or Apple, you own a tiny piece of that company!",
      "If the company grows and earns more money, people want its slices more, so each slice can become worth more.",
    ],
    quiz: {
      q: "If you buy 1 share of Apple, what do you own?",
      options: ["An iPhone", "A tiny piece of the Apple company", "Apple's money"],
      answer: 1,
      why: "A share is a small piece of the company itself.",
    },
  },
  {
    id: "prices",
    emoji: "🎢",
    title: "Why do prices go up and down?",
    body: [
      "A share's price is set by people buying and selling it, a bit like a market for trading cards.",
      "Good news (a hit product, more profit) makes more people want to buy, so the price goes up. Bad news makes people sell, so it goes down.",
      "Prices wiggle every day. That's normal! In this game prices update once a day, after the market closes.",
    ],
    quiz: {
      q: "A company launches a super popular new game. What usually happens to its share price?",
      options: ["It often goes up", "It always goes down", "Nothing ever changes"],
      answer: 0,
      why: "When more people want to buy a share, its price usually rises.",
    },
  },
  {
    id: "profit",
    emoji: "💰",
    title: "Buy, wait, sell: making a profit",
    body: [
      "Profit is the extra coins you get when you sell something for more than you paid.",
      "Example: you buy 10 shares at 100 coins each = 1,000 coins. Later the price is 120. You sell all 10 and get 1,200 coins back.",
      "1,200 − 1,000 = 200 coins of profit! Those coins go straight back into your balance so you can invest them again.",
    ],
    quiz: {
      q: "You bought 1,000 shares at 2,000 and sold them at 2,100. What is your profit?",
      options: ["100 coins", "10,000 coins", "100,000 coins"],
      answer: 2,
      why: "The price went up by 100 for each share: 100 × 1,000 shares = 100,000 coins.",
    },
  },
  {
    id: "loss",
    emoji: "🌧️",
    title: "Losses happen too",
    body: [
      "If the price falls below what you paid, your investment is worth less. That's a loss.",
      "Until you sell, it's only a 'paper' loss (or 'paper' profit): it can still change. When you sell, it becomes real.",
      "Every investor has losing days. Smart investors don't panic: they think about why they bought the company in the first place.",
    ],
    quiz: {
      q: "Your share's price dropped today, but you haven't sold. Is the loss final?",
      options: ["Yes, the coins are gone forever", "No, it's a paper loss: the price can still change"],
      answer: 1,
      why: "A loss only becomes real when you sell.",
    },
  },
  {
    id: "basket",
    emoji: "🧺",
    title: "Don't put all your eggs in one basket",
    body: [
      "If you put all your coins in one company and it has a bad year, your whole portfolio suffers.",
      "Spreading coins over several companies, in different kinds of business (tech, food, banks...), is called diversification.",
      "Then one bad apple doesn't spoil your whole basket!",
    ],
    quiz: {
      q: "Which is usually less risky?",
      options: ["All coins in one company", "Coins spread over many different companies"],
      answer: 1,
      why: "Diversifying means one company's bad luck hurts you less.",
    },
  },
  {
    id: "index",
    emoji: "📊",
    title: "What is an index?",
    body: [
      "An index is a scoreboard for a group of companies. The NIFTY 50 follows 50 big Indian companies; the S&P 500 follows 500 big U.S. ones.",
      "When people say 'the market went up today', they usually mean an index went up.",
      "In this game you can invest in an index too: it's like buying a tiny bit of every company in the group at once.",
    ],
    quiz: {
      q: "What does the NIFTY 50 follow?",
      options: ["50 big Indian companies", "The 50 richest people", "One company called Nifty"],
      answer: 0,
      why: "It's a scoreboard of 50 large companies listed in India.",
    },
  },
  {
    id: "time",
    emoji: "🌳",
    title: "Patience grows money",
    body: [
      "A tiny seed becomes a big tree, slowly. Investing is similar.",
      "Look at a stock's 'MAX' chart: many big companies went up and down a lot, but grew over many years.",
      "Investors who wait patiently often do better than those who buy and sell every day.",
    ],
    quiz: {
      q: "What helps a good investment grow the most?",
      options: ["Checking it every minute", "Time and patience", "Selling at the first dip"],
      answer: 1,
      why: "Good companies tend to grow over years, not days.",
    },
  },
  {
    id: "split",
    emoji: "✂️",
    title: "Splits and bonus shares",
    body: [
      "Sometimes a company cuts its pizza into more slices: a 1-into-2 split turns 1 share of 200 into 2 shares of 100.",
      "You still own the same amount of pizza! The price looks lower, but you have more shares.",
      "This game adjusts for splits automatically, so the charts don't show fake crashes.",
    ],
    quiz: {
      q: "You own 5 shares at 100 coins. After a 1-into-2 split you have...",
      options: ["5 shares at 50", "10 shares at 50", "10 shares at 100"],
      answer: 1,
      why: "Twice the shares at half the price: still worth 500 coins.",
    },
  },
  {
    id: "real",
    emoji: "👨‍👩‍👧",
    title: "Real money is different",
    body: [
      "Here you play with pretend coins, so mistakes are free. That's the best way to learn!",
      "Real investing uses real money, has fees and taxes, and needs a grown-up to open an account.",
      "Show a parent what you've learned: what did you buy, why, and what happened?",
    ],
    quiz: {
      q: "Can you lose real money in this game?",
      options: ["Yes", "No, the coins are pretend"],
      answer: 1,
      why: "Everything here is practice. No real money is involved.",
    },
  },
];

export const TIPS = [
  "A share is a tiny piece of a real company. 🍕",
  "Profit = what you sell for − what you paid. 💰",
  "Spread your coins over different companies so one bad day doesn't hurt as much. 🧺",
  "Prices go up and down every day. Patience usually beats panic. 🌳",
  "An index like the NIFTY 50 or S&P 500 is a scoreboard for many companies at once. 📊",
  "Before you buy, ask: what does this company make, and would people still want it in 10 years? 🤔",
  "A 'paper' profit only becomes real when you sell. ✅",
  "Look at the MAX chart to see how a company grew over many years. 📈",
];

export const tipOfTheDay = () => TIPS[Math.floor(Date.now() / 86_400_000) % TIPS.length];

const DONE_KEY = "stocksim.lessons.done";
export function doneLessons(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
export function markDone(id: string): void {
  try {
    const s = doneLessons();
    s.add(id);
    localStorage.setItem(DONE_KEY, JSON.stringify([...s]));
  } catch { /* storage unavailable: progress is just not remembered */ }
}
