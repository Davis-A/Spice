// Port of Seed.kt. The ids are deterministic UUIDv5s and MUST match the Kotlin ones byte for byte, or a phone and
// the web app on the same account would each upload their own copy of the starter data.
import { Ids, nameKey } from './hlc'

/**
 * First-run data: categories, a starter catalogue and one list. Written for an Australian kitchen. Ids are
 * deterministic, so two devices that seed separately still agree.
 */
const UNCATEGORIZED_KEY = 'uncategorized'

function categoryId(key: string): string {
  return Ids.seedId(`category:${key}`)
}

const catalog: [string, string][] = []
function add(cat: string, names: string) {
  names.split(',').forEach((n) => catalog.push([cat, n.trim()]))
}
  add('fruit_veg', 'Apples, Apricots, Asparagus, Avocados, Baby spinach, Bananas, Basil, Beetroot, Blueberries, ' +
    'Bok choy, Broccoli, Broccolini, Brussels sprouts, Butternut pumpkin, Cabbage, Capsicum, Carrots, ' +
    'Cauliflower, Celery, Cherries, Cherry tomatoes, Chillies, Coriander, Corn cobs, Cucumbers, Custard apples, ' +
    'Eggplant, Figs, Garlic, Ginger, Grapes, Green beans, Honeydew melon, Kale, Kiwifruit, Leeks, Lemons, ' +
    'Lettuce, Limes, Lychees, Mandarins, Mangoes, Mint, Mushrooms, Nectarines, Onions, Oranges, Parsley, ' +
    'Parsnips, Passionfruit, Peaches, Pears, Pineapple, Plums, Pomegranate, Potatoes, Pumpkin, Radishes, ' +
    'Raspberries, Red onions, Rhubarb, Rockmelon, Rocket, Rosemary, Salad mix, Shallots, Silverbeet, ' +
    'Snow peas, Spring onions, Strawberries, Swede, Sweet potato, Thyme, Tomatoes, Watermelon, Zucchini')
  add('bakery', 'Bagels, Bread, Bread rolls, Brioche, Cake, Croissants, Crumpets, Doughnuts, English muffins, ' +
    'Finger buns, Garlic bread, Hot cross buns, Lamingtons, Muffins, Multigrain bread, Pies, Pita bread, ' +
    'Raisin toast, Scones, Sourdough, Souvlaki bread, Turkish bread, White bread, Wholemeal bread, Wraps')
  add('meat_seafood', 'Bacon, Barramundi, Beef mince, Beef roast, Calamari, Chicken breast, Chicken drumsticks, ' +
    'Chicken mince, Chicken thighs, Chicken wings, Corned beef, Fish fillets, Ham, Kangaroo, Lamb chops, ' +
    'Lamb roast, Mussels, Oysters, Pork belly, Pork chops, Pork mince, Prawns, Rissoles, Roast chicken, ' +
    'Salami, Salmon, Sausages, Smoked salmon, Steak')
  // Chilled and frozen things that aren't meat. (Eggs don't need the fridge here: they're with baking.)
  add('fridge_freezer', 'Almond milk, Butter, Chicken nuggets, Cottage cheese, Cream, Cream cheese, Custard, ' +
    'Dips, Feta, Fish fingers, Fresh pasta, Frozen berries, Frozen chips, Frozen corn, Frozen dumplings, ' +
    'Frozen meals, Frozen mixed veg, Frozen peas, Frozen pizza, Frozen prawns, Gelato, Grated cheese, ' +
    'Greek yoghurt, Haloumi, Hummus, Ice, Ice blocks, Ice cream, Milk, Mozzarella, Oat milk, Parmesan, ' +
    'Party pies, Puff pastry, Ricotta, Sausage rolls, Sliced cheese, Sour cream, Soy milk, Spread, ' +
    'Tasty cheese, Thickened cream, Tofu, Yoghurt')
  add('cooking', 'Baking paper, Baking powder, BBQ sauce, Bicarb soda, Breadcrumbs, Brown sugar, Caster sugar, ' +
    'Choc chips, Cinnamon, Cocoa, Coconut milk, Cornflour, Curry paste, Desiccated coconut, Dried herbs, Eggs, ' +
    'Fish sauce, Golden syrup, Gravy, Hoisin sauce, Honey, Icing sugar, Jam, Maple syrup, Mayonnaise, Mustard, ' +
    'Olive oil, Oyster sauce, Paprika, Peanut butter, Pepper, Plain flour, Salt, Self-raising flour, ' +
    'Sesame oil, Soy sauce, Spices, Spray oil, Stock, Sugar, Sweet chilli sauce, Tomato paste, Tomato sauce, ' +
    'Vanilla essence, Vegetable oil, Vinegar, Yeast')
  add('tins_packets', 'Baked beans, Basmati rice, Cereal, Chickpeas, Couscous, Egg noodles, Instant noodles, ' +
    'Kidney beans, Lasagne sheets, Lentils, Long life milk, Muesli, Pasta, Pasta sauce, Quinoa, Rice, Rice noodles, ' +
    'Rolled oats, Spaghetti, Taco kit, Tinned corn, Tinned fruit, Tinned soup, Tinned tomatoes, Tinned tuna')
  add('munchies', 'Biscuits, Chewing gum, Chips, Chocolate, Corn chips, Crackers, Dark chocolate, Dried fruit, ' +
    'Licorice, Lollies, Mints, Muesli bars, Nuts, Popcorn, Pretzels, Rice cakes, Rice crackers, Sultanas, Trail mix')
  add('drinks', 'Apple juice, Bottled water, Coffee beans, Coffee pods, Cordial, Energy drinks, Ground coffee, ' +
    'Herbal tea, Hot chocolate, Iced coffee, Instant coffee, Juice, Kombucha, Lemonade, Mineral water, ' +
    'Orange juice, Soft drink, Sparkling water, Sports drinks, Tea bags')
  add('household', 'Air freshener, Batteries, Bin bags, Bleach, Candles, Cling wrap, Dishwasher tablets, ' +
    'Dishwashing liquid, Fabric softener, Fly spray, Foil, Freezer bags, Glass cleaner, Insect repellent, ' +
    'Laundry liquid, Light globes, Matches, Paper towel, Pegs, Rubber gloves, Sandwich bags, Serviettes, ' +
    'Sponges, Steel wool, Surface spray, Tissues, Toilet cleaner, Toilet paper, Washing powder')
  add('health_beauty', 'Antiseptic cream, Bandaids, Body wash, Conditioner, Contact lens solution, Cotton buds, ' +
    'Dental floss, Deodorant, Face wash, Hair ties, Hand wash, Ibuprofen, Lip balm, Moisturiser, Mouthwash, ' +
    'Pads, Paracetamol, Razors, Shampoo, Shaving cream, Soap, Sunscreen, Tampons, Throat lozenges, ' +
    'Toothbrush, Toothpaste, Vitamins')
  add('baby_pets', 'Baby food, Baby formula, Baby wash, Baby wipes, Bird seed, Cat food, Cat litter, Dog food, ' +
    'Dog treats, Fish food, Flea treatment, Nappies, Nappy bags')

// If a name appears twice, the first category wins.
const seen = new Set<string>()
const distinctCatalog = catalog.filter(([, name]) => {
  const k = nameKey(name)
  if (seen.has(k)) return false
  seen.add(k)
  return true
})

/**
 * The starter catalogue's version. Bump it when adding to `added`, so installs seeded with an older catalogue get
 * the new items once (see Repository.ensureSeeded).
 */
const CATALOG_VERSION = 2

/** Starter items added after the first release, by the CATALOG_VERSION that added them. Each is also in `catalog`. */
const added: [number, string[]][] = [
  [2, ['Souvlaki bread']],
]

export const Seed = {
  CATALOG_VERSION,
  added: added as readonly (readonly [number, readonly string[]])[],
  UNCATEGORIZED_KEY,
  UNCATEGORIZED_ID: categoryId(UNCATEGORIZED_KEY),
  MAIN_LIST_ID: Ids.seedId('list:main'),
  MAIN_LIST_NAME: 'Groceries',

  /** 20 category colours (ARGB), in colour-picker order. Index = Category.colorIndex; 0 is the uncategorised grey. */
  palette: [
    0xff98a2aa, 0xff6fbf8e, 0xffa67c61, 0xfff2c14e, 0xff3fa7b5,
    0xfff28db2, 0xffe8676b, 0xff74cdeb, 0xff5e7f95, 0xff5aa0e6,
    0xff8c9ef0, 0xff6f79c9, 0xff94a8be, 0xffb0897a, 0xff5f9e7a,
    0xff3ebfa6, 0xffa98ae0, 0xff9c6e8f, 0xfffbb24a, 0xfff7845c,
  ] as readonly number[],

  /** (key, name, colour index) in default display order. Keys are stable ids, not shown. */
  categories: [
    [UNCATEGORIZED_KEY, 'Uncategorised', 0],
    ['fruit_veg', 'Fruit & Veg', 1],
    ['bakery', 'Bakery', 2],
    ['meat_seafood', 'Meat & Seafood', 6],
    ['fridge_freezer', 'Fridge & Freezer', 7],
    ['cooking', 'Cooking & Baking', 3],
    ['tins_packets', 'Tins & Packets', 4],
    ['munchies', 'Munchies', 5],
    ['drinks', 'Drinks', 18],
    ['household', 'Household', 8],
    ['health_beauty', 'Health & Beauty', 16],
    ['baby_pets', 'Baby & Pets', 13],
  ] as readonly (readonly [string, string, number])[],

  categoryId,

  /** (category key, name), first category winning for a repeated name. */
  catalog: distinctCatalog as readonly (readonly [string, string])[],
}

/** CSS colour for a palette index (the ARGB value without alpha), e.g. "#98a2aa". */
export function paletteColor(index: number): string {
  const v = Seed.palette[index] ?? Seed.palette[0]
  return '#' + (v & 0xffffff).toString(16).padStart(6, '0')
}
