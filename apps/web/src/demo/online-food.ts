import { one, type Sample } from "./sample-shop";

const KITCHEN = "Shondhya Kitchen";

const portion = (full: number) => one("Portion", "Half", ["Full", full]);

/** A home kitchen, which cooks to order and sends its own riders. */
export const ONLINE_FOOD: Sample = {
  name: KITCHEN,
  type: "restaurant",
  products: [
    {
      name: "Chocolate Cake",
      category: "Cakes",
      priceBdt: 850,
      options: [one("Weight", "1 pound", ["2 pounds", 700])],
    },
    {
      name: "Beef Tehari",
      unit: "plate",
      category: "Rice",
      priceBdt: 240,
      options: [portion(180)],
    },
    {
      name: "Vanilla Cupcakes",
      unit: "box of 6",
      category: "Cakes",
      priceBdt: 420,
      options: [],
      counted: 14,
      lowStockQty: 4,
    },
    {
      name: "Chicken Biryani",
      unit: "plate",
      category: "Rice",
      priceBdt: 220,
      options: [portion(160)],
    },
    {
      name: "Beef Burger",
      category: "Snacks",
      priceBdt: 280,
      options: [
        one("Size", "Regular", ["Large", 90]),
        {
          name: "Extras",
          pick: "any",
          choices: [
            { name: "Cheese", priceBdt: 40 },
            { name: "Fried egg", priceBdt: 30 },
          ],
        },
      ],
    },
    {
      name: "Fried Chicken",
      unit: "4 pieces",
      category: "Snacks",
      priceBdt: 360,
      options: [one("Taste", "Classic", "Naga hot")],
    },
    {
      name: "Mango Lassi",
      unit: "glass",
      category: "Drinks",
      priceBdt: 120,
      options: [],
    },
    {
      name: "Vegetable Khichuri",
      unit: "plate",
      category: "Rice",
      priceBdt: 160,
      options: [],
      isAvailable: false,
    },
    {
      name: "Beef Kala Bhuna",
      unit: "bowl",
      category: "Curry",
      priceBdt: 380,
      options: [],
    },
    {
      name: "Frozen Paratha",
      unit: "pack of 10",
      category: "Snacks",
      priceBdt: 180,
      options: [],
      counted: 6,
      lowStockQty: 8,
    },
  ],
  stages: { Approved: "Cooking", Loaded: "Ready" },
  usesCourier: false,
  usernames: {
    instagram: "shondhya.kitchen",
    telegram: "shondhya_orders_bot",
  },
  botName: "Shondhya Orders Bot",
  tag: "Birthday",
  quickReplies: {
    price: {
      shortcut: "cake",
      title: "Cake orders",
      content:
        "Please order a cake one day ahead, and tell us the weight and the words to write on it.",
    },
    delivery: {
      shortcut: "delivery",
      title: "Delivery time",
      content:
        "We deliver inside Dhaka from 12 noon to 10 PM, about an hour after you order.",
    },
  },
  deliveryFees: [
    { name: "Mirpur and nearby", priceBdt: 80 },
    { name: "Rest of Dhaka", priceBdt: 130 },
  ],
  contactNames: {
    "Jamal Uddin": "Nusrat Jahan",
    "shirin.shop": "shirin.akter",
  },
  customerNote: "Does not eat spicy food.",
  answered: [
    ["Do you have biryani today?", "Yes, half is ৳220 and full is ৳380."],
    ["Is the food halal?", "Yes, everything we cook is halal."],
    ["How long will it take?", "About an hour, with delivery."],
    ["Do you deliver to Uttara?", "Yes, the charge is ৳130."],
    ["Can you make it less spicy?", "Sure, we will tell the kitchen."],
    ["How early must I order a cake?", "One day ahead, please."],
    ["Can you write a name on the cake?", "Yes, send us the words here."],
    ["Is cash on delivery possible?", "Yes, you can pay the rider."],
    ["I sent the bKash payment", "Received, thank you."],
    ["Can I collect it myself?", "Yes, from Mirpur 10. We will call you."],
    ["The tehari was really good", "Thank you! We are happy you liked it."],
    ["Are you open on Friday?", "Yes, from 12 noon to 10 PM."],
  ],
  lines: {
    "Hi, do you have Soybean Oil 5 L in stock?":
      "Hi, can I get chicken biryani for tomorrow night?",
    "Yes, it is available at ৳845 per can. How many would you like?":
      "Yes, of course. Half is ৳220 and full is ৳380. How many would you like?",
    "10 cans please. And 4 bags of Miniket rice":
      "2 full, less spicy please. And 2 mango lassi. I need it at 8 PM",
    "Noted: 10 cans of Soybean Oil 5 L and 4 bags of Miniket Rice 25 kg. Could you share the delivery address and a phone number?":
      "Noted: 2 Chicken Biryani (Full), less spicy, and 2 Mango Lassi for tomorrow at 8 PM. Could you share the delivery address and a phone number?",
    "Thank you. The total is ৳15,930, including ৳80 delivery. Shall I send this order to our team?":
      "Thank you. The total is ৳1,080, including ৳80 delivery. Shall I send this order to our team?",
    "Hello! Yes, for orders above ৳5,000.":
      "Hello! Yes, for orders above ৳1,500.",
    "Perfect, I will send my list tonight":
      "Perfect. Please write Happy Birthday Nabila on the cake",
    "Saw your post about the tea offer. Is it still on?":
      "Saw your post about the burger offer. Is it still on?",
    "Yes, the offer is running this week. Would you like the details?":
      "Yes, it runs all week. Would you like the details?",
    "Your order is on the way today.": "Your order is ready to collect.",
    "Received, all good": "Great, I will be there in ten minutes",
    "Welcome to Meghna Distribution! How can we help?": `Welcome to ${KITCHEN}! How can we help?`,
    "Price list please": "Can I see today's menu please",
    "Can you send 20 cases of mango drink on Sunday?":
      "Can you cook tehari for 20 people on Sunday?",
    "Yes, booked for Sunday morning.":
      "Yes, we can. We will call you about the time.",
    "One detergent pack was torn": "The lassi had spilled a little",
    "Sorry about that. We will replace it with your next delivery.":
      "Sorry about that. The next one is on us.",
    "When will the courier arrive?": "When will the rider arrive?",
    "It is out for delivery now.": "The rider is ten minutes away.",
    "Need the invoice for last week":
      "Can I get the invoice for my last order?",
    "Do you supply to Khilgaon?": "Do you deliver to Khilgaon?",
    "Please add 5 boxes of noodles": "Please add a fried chicken to my order",
  },
  draft: [
    { product: 3, quantity: 2, choices: ["Full"], note: "Less spicy" },
    { product: 6, quantity: 2, choices: [] },
  ],
  draftNeeded: { days: 1, time: "20:00" },
  needed: {
    "0fbdb3f8-353d-4ed5-b42d-ae4f1cd17fcb": { hours: 1.5 },
    "4a642171-420c-4b6a-a937-7c77131f8838": {
      days: 2,
      time: "17:00",
      itemNote: "Write: Happy Birthday Nabila",
    },
    "88fea9dd-6dd3-4315-81e6-543824d1dae1": {
      hours: 2,
      itemNote: "Less spicy",
    },
  },
  pickups: ["e2c56808-2727-4988-846c-5b91bf5abc5d"],
};
