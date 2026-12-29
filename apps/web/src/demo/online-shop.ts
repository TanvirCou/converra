import { one, type Sample } from "./sample-shop";

const SHOP = "Meghla Fashion";

const sizes = one("Size", "S", "M", "L", ["XL", 100]);

/** An online shop, which sends its parcels by courier. */
export const ONLINE_SHOP: Sample = {
  name: SHOP,
  type: "shop",
  products: [
    {
      name: "Block Print Kurti",
      sku: "KUR-01",
      category: "Women",
      priceBdt: 1290,
      options: [sizes, one("Colour", "Teal", "Maroon", "Mustard")],
      counted: 42,
      lowStockQty: 10,
    },
    {
      name: "Cotton Saree",
      sku: "SAR-01",
      category: "Women",
      priceBdt: 2450,
      options: [one("Colour", "Red", "Indigo")],
      counted: 9,
      lowStockQty: 10,
    },
    {
      name: "Casual Shirt",
      sku: "SHT-01",
      category: "Men",
      priceBdt: 1150,
      options: [sizes, one("Colour", "Sky blue", "White")],
      counted: 38,
      lowStockQty: 10,
    },
    {
      name: "Cotton Panjabi",
      sku: "PAN-01",
      category: "Men",
      priceBdt: 1850,
      options: [one("Size", "40", "42", "44"), one("Colour", "Cream", "Navy")],
      counted: 26,
    },
    {
      name: "Denim Jacket",
      sku: "JKT-01",
      category: "Men",
      priceBdt: 2650,
      options: [sizes],
      counted: 5,
      lowStockQty: 6,
    },
    {
      name: "Printed T-shirt",
      sku: "TSH-01",
      category: "Men",
      priceBdt: 550,
      options: [sizes, one("Colour", "Coral", "Black")],
      counted: 90,
    },
    {
      name: "Shoulder Bag",
      sku: "BAG-01",
      category: "Bags and shoes",
      priceBdt: 1650,
      options: [one("Colour", "Tan", "Black")],
      counted: 21,
      lowStockQty: 5,
    },
    {
      name: "Canvas Tote Bag",
      sku: "BAG-02",
      category: "Bags and shoes",
      priceBdt: 450,
      options: [],
      counted: 64,
    },
    {
      name: "Kids' Frock",
      sku: "KID-01",
      category: "Kids",
      priceBdt: 850,
      options: [one("Age", "2-3 years", "4-5 years", "6-7 years")],
      counted: 33,
      lowStockQty: 8,
    },
    {
      name: "Leather Sandals",
      sku: "SND-01",
      category: "Bags and shoes",
      priceBdt: 1390,
      options: [one("Size", "38", "39", "40", "41", "42")],
      counted: 29,
    },
  ],
  stages: { Approved: "Confirmed", Loaded: "Packed" },
  usesCourier: true,
  usernames: { instagram: "meghla.fashion", telegram: "meghla_orders_bot" },
  botName: "Meghla Orders Bot",
  tag: "Exchange",
  quickReplies: {
    price: {
      shortcut: "size",
      title: "Size guide",
      content:
        "Chest: S 36, M 38, L 40, XL 42 inches. Between two sizes, take the larger one.",
    },
  },
  contactNames: {
    "Jamal Uddin": "Nusrat Jahan",
    "shirin.shop": "shirin.akter",
  },
  customerNote: "Usually takes size M.",
  answered: [
    ["Is this still in stock?", "Yes, it is available in M and L."],
    ["Do you have this in black?", "Yes, black is available."],
    [
      "What is the price of the panjabi?",
      "It is ৳1,850. All sizes are in stock.",
    ],
    ["How long is delivery to Sylhet?", "Two to three days by courier."],
    ["Is cash on delivery possible?", "Yes, you can pay when you receive it."],
    ["Can I exchange the size?", "Yes, within seven days if it is unused."],
    [
      "When will my parcel arrive?",
      "It is with the courier. Tomorrow, most likely.",
    ],
    ["Please confirm my order", "Confirmed. We are packing it today."],
    ["Is the saree pure cotton?", "Yes, it is 100% cotton."],
    ["Can you send me more pictures?", "Sure, here they are."],
    ["I sent the bKash payment", "Received, thank you."],
    ["What is the delivery charge?", "৳80 inside Dhaka and ৳130 outside."],
  ],
  lines: {
    "Hi, do you have Soybean Oil 5 L in stock?":
      "Hi, do you have the Block Print Kurti in M?",
    "Yes, it is available at ৳845 per can. How many would you like?":
      "Yes, M is in stock in teal, maroon and mustard. It is ৳1,290. Which colour would you like?",
    "10 cans please. And 4 bags of Miniket rice":
      "Teal please. And one tan shoulder bag",
    "Noted: 10 cans of Soybean Oil 5 L and 4 bags of Miniket Rice 25 kg. Could you share the delivery address and a phone number?":
      "Noted: 1 Block Print Kurti (M, Teal) and 1 Shoulder Bag (Tan). Could you share the delivery address and a phone number?",
    "Thank you. The total is ৳15,930, including ৳80 delivery. Shall I send this order to our team?":
      "Thank you. The total is ৳3,020, including ৳80 delivery. Shall I send this order to our team?",
    "Hello! Yes, for orders above ৳5,000.":
      "Hello! Yes, for orders above ৳3,000.",
    "Perfect, I will send my list tonight":
      "Perfect, I will choose two kurtis tonight",
    "Saw your post about the tea offer. Is it still on?":
      "Saw your post about the winter sale. Is it still on?",
    "Yes, the offer is running this week. Would you like the details?":
      "Yes, it runs all week. Would you like the details?",
    "Received, all good": "Received it, the fitting is perfect",
    "Welcome to Meghna Distribution! How can we help?": `Welcome to ${SHOP}! How can we help?`,
    "Price list please": "Show me your new panjabi please",
    "Can you send 20 cases of mango drink on Sunday?":
      "It is a gift. Can you deliver the shirt on Sunday?",
    "Yes, booked for Sunday morning.":
      "Yes, we will send it for Sunday morning.",
    "One detergent pack was torn": "The kurti I got is one size too small",
    "Sorry about that. We will replace it with your next delivery.":
      "No problem. We will send an L and take the other one back.",
    "Need the invoice for last week":
      "Can I get the invoice for my last order?",
    "Do you supply to Khilgaon?": "Do you deliver to Khilgaon?",
    "Please add 5 boxes of noodles": "Please add a tote bag to my order",
  },
  draft: [
    { product: 0, quantity: 1, choices: ["M", "Teal"] },
    { product: 6, quantity: 1, choices: ["Tan"] },
  ],
  needed: {
    "0fbdb3f8-353d-4ed5-b42d-ae4f1cd17fcb": { days: 1, time: "11:00" },
    "4a642171-420c-4b6a-a937-7c77131f8838": {
      days: 2,
      time: "17:00",
      itemNote: "Gift wrap it, please",
    },
  },
};
