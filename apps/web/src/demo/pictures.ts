/** Drawings for the sample products, so the demo carries nobody's photos. */

const pack = (body: string, band: string, art: string) =>
  `<path d="M28 20h44l4 8v52a4 4 0 0 1-4 4H28a4 4 0 0 1-4-4V28z" fill="${body}"/><path d="M28 20h44l4 8H24z" fill="#0002"/><path d="M24 44h52v26H24z" fill="${band}"/>${art}`;

const sack = (body: string, grain: string) =>
  `<path d="M34 24h32l-4 8c12 8 16 20 16 32 0 14-6 20-28 20s-28-6-28-20c0-12 4-24 16-32z" fill="${body}"/><path d="M36 30h28v4H36z" fill="#0003"/><circle cx="50" cy="60" r="14" fill="#fff"/>${[
    [44, 58],
    [51, 54],
    [56, 60],
    [48, 65],
    [54, 67],
  ]
    .map(
      ([x, y]) =>
        `<ellipse cx="${x}" cy="${y}" rx="4" ry="2.4" transform="rotate(-30 ${x} ${y})" fill="${grain}"/>`,
    )
    .join("")}`;

const leaf =
  '<path d="M38 64c0-12 10-16 24-16 0 12-8 18-24 16zm0 0 14-10" fill="#5f9e4a" stroke="#fff" stroke-width="1.5"/>';
const bubbles =
  '<g fill="#fff"><circle cx="42" cy="58" r="7"/><circle cx="55" cy="54" r="5"/><circle cx="58" cy="63" r="4"/></g>';
const drop =
  '<path d="M50 48c6 8 8 11 8 14a8 8 0 0 1-16 0c0-3 2-6 8-14z" fill="#fff"/>';

const dots = (at: [x: number, y: number][], r: number) =>
  at.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join("");

const plate = (rice: string, art: string) =>
  `<ellipse cx="50" cy="66" rx="38" ry="15" fill="#fff"/><ellipse cx="50" cy="64" rx="30" ry="10" fill="#e3e8ea"/><path d="M23 63c2-22 14-32 27-32s25 10 27 32c-6 8-48 8-54 0z" fill="${rice}"/>${art}`;
const bowl = (food: string, body: string, art: string) =>
  `<path d="M16 48h68c0 22-13 34-34 34S16 70 16 48z" fill="${body}"/><ellipse cx="50" cy="48" rx="34" ry="12" fill="#fff"/><ellipse cx="50" cy="48" rx="29" ry="9" fill="${food}"/>${art}`;
const grains = (color: string) =>
  `<g stroke="${color}" stroke-width="2" stroke-linecap="round"><path d="M34 54l5-3M42 42l4 3M56 39l5 2M64 51l4 4M49 57l5-2M37 47l1-5M60 60l5-1"/></g>`;
const drumstick = (x: number, y: number, turn: number) =>
  `<g transform="translate(${x} ${y}) rotate(${turn})"><path d="M-2.5 6h5v13h-5z" fill="#fdf3e0"/><circle cx="-2.5" cy="20" r="3" fill="#fdf3e0"/><circle cx="2.5" cy="20" r="3" fill="#fdf3e0"/><path d="M0-13c9 0 12 8 9 15-2 5-5 8-9 8s-7-3-9-8c-3-7 0-15 9-15z" fill="#b8642a"/><path d="M-4-7c2-2 4-2 6-1" stroke="#e09a55" stroke-width="2" fill="none" stroke-linecap="round"/></g>`;

const PICTURES: [name: string, background: string, art: string][] = [
  [
    "Beauty Soap",
    "#fce7ef",
    `<rect x="18" y="38" width="64" height="34" rx="14" fill="#e88aa8"/><rect x="28" y="46" width="44" height="18" rx="9" fill="#f6b9cc"/><g fill="#fff"><circle cx="70" cy="30" r="6"/><circle cx="80" cy="36" r="3"/><circle cx="60" cy="27" r="3"/></g>`,
  ],
  ["Black Tea", "#eaf3e4", pack("#3d5a35", "#f4ecd6", leaf)],
  ["Detergent Powder", "#e2eefb", pack("#2f6fb5", "#6aa8e6", bubbles)],
  [
    "Mango Drink",
    "#fff1d6",
    `<path d="M42 14h16v10l6 10v46a5 5 0 0 1-5 5H41a5 5 0 0 1-5-5V34l6-10z" fill="#f6a623"/><path d="M42 14h16v7H42z" fill="#4a8f3c"/><path d="M36 46h28v24H36z" fill="#fff"/><path d="M44 62c-3-8 4-13 11-11 5 5 1 14-6 14-2 0-4-1-5-3z" fill="#f28c1b"/>`,
  ],
  ["Milk Powder", "#e8f1fa", pack("#f7fafc", "#3b82c4", drop)],
  ["Miniket Rice", "#f3eee2", sack("#c9a66b", "#e9dcc0")],
  ["Red Lentils", "#fbe9e0", sack("#a8583a", "#e2703a")],
  [
    "Soybean Oil",
    "#fdf6d8",
    `<path d="M40 14h12v10h6c8 4 12 10 12 18v36a6 6 0 0 1-6 6H36a6 6 0 0 1-6-6V42c0-8 4-14 10-18z" fill="#f2c230"/><path d="M39 12h14v8H39z" fill="#c43d2f"/><path d="M58 32c5 3 6 7 6 12h-8z" fill="#fdf6d8"/><path d="M30 50h40v20H30z" fill="#fff"/><path d="M50 52c4 5 5 7 5 9a5 5 0 0 1-10 0c0-2 1-4 5-9z" fill="#f2c230"/>`,
  ],
  // The online shop's own.
  [
    "Block Print Kurti",
    "#dff1ec",
    `<path d="M38 16h24l16 9-6 17-7-3v45H35V39l-7 3-6-17z" fill="#1f8a7a"/><path d="M43 16h14l-7 14z" fill="#dff1ec"/><path d="M50 30v14" stroke="#f4d58d" stroke-width="2"/><g fill="#f4d58d">${dots(
      [
        [42, 50],
        [50, 50],
        [58, 50],
        [42, 60],
        [50, 60],
        [58, 60],
        [42, 70],
        [50, 70],
        [58, 70],
      ],
      1.8,
    )}</g><path d="M35 77h30v3H35z" fill="#f4d58d"/>`,
  ],
  [
    "Cotton Saree",
    "#fbe6e4",
    `<rect x="22" y="26" width="56" height="50" rx="4" fill="#b9303a"/><path d="M22 38h56M22 51h56M22 64h56" stroke="#0002" stroke-width="1.5"/><path d="M54 26h16v50H54z" fill="#e2b04a"/><g fill="#b9303a">${dots(
      [
        [62, 33],
        [62, 45],
        [62, 57],
        [62, 69],
      ],
      3,
    )}</g>`,
  ],
  [
    "Casual Shirt",
    "#e6eef8",
    `<path d="M36 20h28l17 12-8 15-8-4v41H35V43l-8 4-8-15z" fill="#7fb2e0"/><path d="M36 20l14 11 14-11 4 7-10 9-8-5-8 5-10-9z" fill="#5b93c6"/><path d="M50 31v53" stroke="#4a80b2" stroke-width="1.5"/><g fill="#fff">${dots(
      [
        [53, 42],
        [53, 53],
        [53, 64],
        [53, 75],
      ],
      1.4,
    )}</g><path d="M56 44h8v9h-8z" fill="#5b93c6"/>`,
  ],
  [
    "Cotton Panjabi",
    "#eee9dc",
    `<path d="M39 14h22l16 10-5 32-8-1V38v50H36V38v17l-8 1-5-32z" fill="#fffaf0" stroke="#d8cdb0"/><path d="M44 13h12v6H44z" fill="#d9b566"/><path d="M47 19h6v24h-6z" fill="#e8d09a"/><g fill="#9a7a33">${dots(
      [
        [50, 25],
        [50, 32],
        [50, 39],
      ],
      1.2,
    )}</g>`,
  ],
  [
    "Denim Jacket",
    "#e3e8ef",
    `<path d="M35 21h30l17 11-5 38-10-2V46v32H33V46v22l-10 2-5-38z" fill="#3f6596"/><path d="M35 21l15 9 15-9 3 8-18 10-18-10z" fill="#2c4a73"/><path d="M50 38v40M33 72h34" stroke="#e0a83e" stroke-width="1.5" stroke-dasharray="3 2"/><g fill="#2c4a73"><path d="M37 46h9v8h-9zM54 46h9v8h-9z"/></g>`,
  ],
  [
    "Printed T-shirt",
    "#fff0e6",
    `<path d="M36 22c4 7 24 7 28 0l19 11-8 16-9-4v37H34V45l-9 4-8-16z" fill="#ef7f5f"/><circle cx="50" cy="55" r="11" fill="#ffd66b"/><path d="M39 60c7-6 15 4 22-2v3a11 11 0 0 1-22 1z" fill="#1f8a7a"/>`,
  ],
  [
    "Shoulder Bag",
    "#f6ece2",
    `<path d="M32 46c0-38 36-38 36 0" fill="none" stroke="#8a5a34" stroke-width="4"/><rect x="21" y="42" width="58" height="38" rx="8" fill="#b9793f"/><path d="M21 50a8 8 0 0 1 8-8h42a8 8 0 0 1 8 8c0 12-58 12-58 0z" fill="#9c6231"/><rect x="45" y="54" width="10" height="9" rx="2" fill="#f0c869"/>`,
  ],
  [
    "Canvas Tote Bag",
    "#e8f0e4",
    `<path d="M38 42V28c0-13 24-13 24 0v14" fill="none" stroke="#b7a274" stroke-width="4"/><path d="M26 38h48l4 46H22z" fill="#efe3c4"/><path d="M50 76V54" stroke="#4e8a55" stroke-width="2"/><path d="M50 62c-10 0-12-7-12-10 8 0 12 4 12 10zm0-5c0-8 5-11 12-11 0 7-4 11-12 11z" fill="#4e8a55"/>`,
  ],
  [
    "Kids' Frock",
    "#fdeaf2",
    `<path d="M40 20l4 8h12l4-8 7 4-5 20H38l-5-20z" fill="#f07ba5"/><path d="M38 47h24l16 33H22z" fill="#f7a8c4"/><path d="M37 43h26v5H37z" fill="#fff"/><g fill="#fff">${dots(
      [
        [42, 58],
        [54, 56],
        [62, 66],
        [48, 69],
        [35, 70],
        [58, 75],
      ],
      2,
    )}</g>`,
  ],
  [
    "Leather Sandals",
    "#efe8df",
    `<g><rect x="25" y="20" width="21" height="62" rx="10.5" fill="#7a4a28"/><rect x="54" y="20" width="21" height="62" rx="10.5" fill="#7a4a28"/></g><g stroke="#c98d55" stroke-width="6" fill="none"><path d="M25 42l21-7M25 35l21 7M54 42l21-7M54 35l21 7M25 62h21M54 62h21"/></g>`,
  ],
  // The kitchen's own.
  [
    "Chocolate Cake",
    "#fbe9ea",
    `<ellipse cx="50" cy="78" rx="36" ry="6" fill="#fff"/><path d="M22 42h56v34H22z" fill="#5b3423"/><path d="M22 57h56v5H22z" fill="#f3dcc0"/><path d="M22 40c0-5 56-5 56 0v8c0 5-6 5-6 0 0 8-8 8-8 0 0 5-7 5-7 0 0 9-8 9-8 0 0 5-7 5-7 0 0 8-8 8-8 0 0 5-12 5-12 0z" fill="#8a5238"/><g fill="#fff"><circle cx="32" cy="35" r="5"/><circle cx="50" cy="34" r="5"/><circle cx="68" cy="35" r="5"/></g><g fill="#d6283f">${dots(
      [
        [32, 29],
        [50, 28],
        [68, 29],
      ],
      4,
    )}</g>`,
  ],
  [
    "Beef Tehari",
    "#eaf1dc",
    plate(
      "#e9c65a",
      `${grains("#c99a2c")}<g fill="#7a4426"><rect x="40" y="33" width="11" height="8" rx="3"/><rect x="53" y="44" width="12" height="9" rx="3"/><rect x="36" y="49" width="11" height="8" rx="3"/></g><path d="M58 33c4-7 9-7 12-4-2 5-7 7-12 4z" fill="#4e8a55"/>`,
    ),
  ],
  [
    "Vanilla Cupcakes",
    "#e6f0f8",
    `<path d="M30 54h40l-6 28H36z" fill="#5fa7c9"/><path d="M38 54l3 28M46 54l1 28M54 54l-1 28M62 54l-3 28" stroke="#fff8" stroke-width="2"/><path d="M27 54c-3-9 5-13 9-13-1-8 7-11 11-10 0-6 3-9 5-11 1 5 4 6 5 11 6 0 9 5 8 10 6 1 11 6 8 13z" fill="#fff6dc"/><g fill="#ef7f8f">${dots(
      [
        [38, 47],
        [50, 40],
        [60, 48],
        [48, 50],
        [54, 31],
      ],
      1.8,
    )}</g>`,
  ],
  [
    "Chicken Biryani",
    "#fdeedb",
    plate(
      "#f0a63c",
      `${grains("#fff1c9")}${drumstick(50, 40, 40)}<path d="M66 40c5-3 9-1 10 3-4 3-8 2-10-3z" fill="#4e8a55"/>`,
    ),
  ],
  [
    "Beef Burger",
    "#fdf3d3",
    `<path d="M22 46c0-32 56-32 56 0z" fill="#d98c3f"/><g fill="#fbe6bd">${dots(
      [
        [38, 33],
        [50, 28],
        [61, 34],
        [46, 39],
      ],
      1.7,
    )}</g><path d="M20 48c5-5 9 4 15 0s9 4 15 0 9 4 15 0 10 5 15 0v5H20z" fill="#69a84f"/><rect x="21" y="53" width="58" height="6" fill="#f6c843"/><path d="M58 59h14l-7 6z" fill="#f6c843"/><rect x="21" y="59" width="58" height="10" rx="5" fill="#6b3a22"/><path d="M23 71h54c0 8-4 11-10 11H33c-6 0-10-3-10-11z" fill="#d98c3f"/>`,
  ],
  [
    "Fried Chicken",
    "#fbe5df",
    `${drumstick(36, 34, 160)}${drumstick(64, 34, 200)}${drumstick(50, 30, 180)}<path d="M24 42h52l-7 42H31z" fill="#fff"/><path d="M24 42h10l3 42h-6zM45 42h10l-1 42h-8zM66 42h10l-7 42h-6z" fill="#cf3b34"/>`,
  ],
  [
    "Mango Lassi",
    "#fff4d9",
    `<path d="M58 8l-6 34" stroke="#cf3b34" stroke-width="4" stroke-linecap="round"/><path d="M30 26h40l-6 58H36z" fill="#fff"/><path d="M32 36h36l-5 44H37z" fill="#f8b437"/><path d="M32 36c6-7 30-7 36 0-6 5-30 5-36 0z" fill="#fff3cf"/><path d="M44 35c3-3 7-3 10-1-3 3-7 3-10 1z" fill="#5f9e4a"/>`,
  ],
  [
    "Vegetable Khichuri",
    "#eef3e0",
    bowl(
      "#e8bf45",
      "#3f8a7a",
      `<g fill="#e2703a">${dots(
        [
          [38, 46],
          [56, 51],
          [65, 46],
        ],
        3,
      )}</g><g fill="#5f9e4a">${dots(
        [
          [46, 51],
          [50, 44],
          [60, 43],
          [33, 50],
        ],
        2.6,
      )}</g>`,
    ),
  ],
  [
    "Beef Kala Bhuna",
    "#f1e4dc",
    bowl(
      "#4a2415",
      "#b5482f",
      `<g fill="#2b130b"><rect x="33" y="43" width="12" height="8" rx="3"/><rect x="48" y="46" width="13" height="8" rx="3"/><rect x="54" y="40" width="11" height="6" rx="3"/></g><path d="M44 42l9-2M63 50l6-3" stroke="#d6283f" stroke-width="2.5" stroke-linecap="round"/>`,
    ),
  ],
  [
    "Frozen Paratha",
    "#e2eff6",
    `<g stroke="#c08f45" stroke-width="1.5"><ellipse cx="50" cy="70" rx="33" ry="12" fill="#e8c583"/><ellipse cx="50" cy="61" rx="33" ry="12" fill="#efd198"/><ellipse cx="50" cy="52" rx="33" ry="12" fill="#f5dcab"/></g><path d="M50 44c13 0 22 3 22 8s-9 7-20 7-17-3-17-7 7-5 14-5 11 2 11 4-4 3-8 3" fill="none" stroke="#c08f45" stroke-width="1.8" stroke-linecap="round"/>`,
  ],
];

/** Null for a product without a drawing, which shows how that looks too. */
export function productPicture(name: string): string | null {
  const found = PICTURES.find(([start]) => name.startsWith(start));
  if (!found) return null;
  const [, background, art] = found;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 100 100"><rect width="100" height="100" fill="${background}"/>${art}</svg>`,
  )}`;
}

const logo = (background: string, art: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="512" height="512"><rect width="100" height="100" rx="20" fill="${background}"/>${art}</svg>`,
  )}`;

/** A cloud, a river and the evening: what Meghla, Meghna and Shondhya mean. */
export const SHOP_LOGOS = {
  shop: logo(
    "#a63d57",
    '<path d="M31 68a14 14 0 0 1-1-28 21 21 0 0 1 40-3 15.5 15.5 0 0 1 0 31z" fill="#fff"/><path d="M40 54c0 13 20 13 20 0" fill="none" stroke="#a63d57" stroke-width="5" stroke-linecap="round"/>',
  ),
  food: logo(
    "#d9822b",
    '<path d="M30 48a20 20 0 0 1 40 0z" fill="#ffe2a8"/><path d="M50 16v7M27 25l5 5M73 25l-5 5" stroke="#ffe2a8" stroke-width="5" stroke-linecap="round"/><path d="M18 52h64c0 18-13 29-32 29S18 70 18 52z" fill="#fff"/>',
  ),
  distributor: logo(
    "#1f5f54",
    '<g fill="none" stroke-width="7" stroke-linecap="round"><path d="M20 40c10-9 20-9 30 0s20 9 30 0" stroke="#fff"/><path d="M20 56c10-9 20-9 30 0s20 9 30 0" stroke="#a9dcd0"/><path d="M20 72c10-9 20-9 30 0s20 9 30 0" stroke="#5fb3a2"/></g>',
  ),
};
