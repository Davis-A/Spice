package app.spice.grocery.data

/**
 * First-run data: categories, a starter catalogue and one list. Written for an Australian kitchen. Ids are
 * deterministic, so two phones that seed separately still agree.
 */
object Seed {
    const val UNCATEGORIZED_KEY = "uncategorized"
    val UNCATEGORIZED_ID: String = Ids.seedId("category:$UNCATEGORIZED_KEY")
    val MAIN_LIST_ID: String = Ids.seedId("list:main")
    const val MAIN_LIST_NAME = "Groceries"

    /** 20 category colours, in colour-picker order. Index = Category.colorIndex; 0 is the uncategorised grey. */
    val palette: List<Long> = listOf(
        0xFF98A2AA, 0xFF6FBF8E, 0xFFA67C61, 0xFFF2C14E, 0xFF3FA7B5,
        0xFFF28DB2, 0xFFE8676B, 0xFF74CDEB, 0xFF5E7F95, 0xFF5AA0E6,
        0xFF8C9EF0, 0xFF6F79C9, 0xFF94A8BE, 0xFFB0897A, 0xFF5F9E7A,
        0xFF3EBFA6, 0xFFA98AE0, 0xFF9C6E8F, 0xFFFBB24A, 0xFFF7845C,
    )

    // (key, name, colour index) in default display order. Keys are stable ids, not shown.
    val categories = listOf(
        Triple(UNCATEGORIZED_KEY, "Uncategorised", 0),
        Triple("fruit_veg", "Fruit & Veg", 1),
        Triple("bakery", "Bakery", 2),
        Triple("meat_seafood", "Meat & Seafood", 6),
        Triple("fridge_freezer", "Fridge & Freezer", 7),
        Triple("cooking", "Cooking & Baking", 3),
        Triple("tins_packets", "Tins & Packets", 4),
        Triple("munchies", "Munchies", 5),
        Triple("drinks", "Drinks", 18),
        Triple("household", "Household", 8),
        Triple("health_beauty", "Health & Beauty", 16),
        Triple("baby_pets", "Baby & Pets", 13),
    )

    fun categoryId(key: String) = Ids.seedId("category:$key")

    /**
     * The starter catalogue's version. Bump it when adding to [added], so installs seeded with an older catalogue get
     * the new items once (see Repository.ensureSeeded).
     */
    const val CATALOG_VERSION = 2

    /** Starter items added after the first release, by the [CATALOG_VERSION] that added them. Each is also in [catalog]. */
    val added: Map<Int, List<String>> = mapOf(
        2 to listOf("Souvlaki bread"),
    )

    // If a name appears twice, the first category wins.
    val catalog: List<Pair<String, String>> = buildList {
        fun add(cat: String, names: String) = names.split(",").forEach { add(cat to it.trim()) }
        add("fruit_veg", "Apples, Apricots, Asparagus, Avocados, Baby spinach, Bananas, Basil, Beetroot, Blueberries, " +
            "Bok choy, Broccoli, Broccolini, Brussels sprouts, Butternut pumpkin, Cabbage, Capsicum, Carrots, " +
            "Cauliflower, Celery, Cherries, Cherry tomatoes, Chillies, Coriander, Corn cobs, Cucumbers, Custard apples, " +
            "Eggplant, Figs, Garlic, Ginger, Grapes, Green beans, Honeydew melon, Kale, Kiwifruit, Leeks, Lemons, " +
            "Lettuce, Limes, Lychees, Mandarins, Mangoes, Mint, Mushrooms, Nectarines, Onions, Oranges, Parsley, " +
            "Parsnips, Passionfruit, Peaches, Pears, Pineapple, Plums, Pomegranate, Potatoes, Pumpkin, Radishes, " +
            "Raspberries, Red onions, Rhubarb, Rockmelon, Rocket, Rosemary, Salad mix, Shallots, Silverbeet, " +
            "Snow peas, Spring onions, Strawberries, Swede, Sweet potato, Thyme, Tomatoes, Watermelon, Zucchini")
        add("bakery", "Bagels, Bread, Bread rolls, Brioche, Cake, Croissants, Crumpets, Doughnuts, English muffins, " +
            "Finger buns, Garlic bread, Hot cross buns, Lamingtons, Muffins, Multigrain bread, Pies, Pita bread, " +
            "Raisin toast, Scones, Sourdough, Souvlaki bread, Turkish bread, White bread, Wholemeal bread, Wraps")
        add("meat_seafood", "Bacon, Barramundi, Beef mince, Beef roast, Calamari, Chicken breast, Chicken drumsticks, " +
            "Chicken mince, Chicken thighs, Chicken wings, Corned beef, Fish fillets, Ham, Kangaroo, Lamb chops, " +
            "Lamb roast, Mussels, Oysters, Pork belly, Pork chops, Pork mince, Prawns, Rissoles, Roast chicken, " +
            "Salami, Salmon, Sausages, Smoked salmon, Steak")
        // Chilled and frozen things that aren't meat. (Eggs don't need the fridge here: they're with baking.)
        add("fridge_freezer", "Almond milk, Butter, Chicken nuggets, Cottage cheese, Cream, Cream cheese, Custard, " +
            "Dips, Feta, Fish fingers, Fresh pasta, Frozen berries, Frozen chips, Frozen corn, Frozen dumplings, " +
            "Frozen meals, Frozen mixed veg, Frozen peas, Frozen pizza, Frozen prawns, Gelato, Grated cheese, " +
            "Greek yoghurt, Haloumi, Hummus, Ice, Ice blocks, Ice cream, Milk, Mozzarella, Oat milk, Parmesan, " +
            "Party pies, Puff pastry, Ricotta, Sausage rolls, Sliced cheese, Sour cream, Soy milk, Spread, " +
            "Tasty cheese, Thickened cream, Tofu, Yoghurt")
        add("cooking", "Baking paper, Baking powder, BBQ sauce, Bicarb soda, Breadcrumbs, Brown sugar, Caster sugar, " +
            "Choc chips, Cinnamon, Cocoa, Coconut milk, Cornflour, Curry paste, Desiccated coconut, Dried herbs, Eggs, " +
            "Fish sauce, Golden syrup, Gravy, Hoisin sauce, Honey, Icing sugar, Jam, Maple syrup, Mayonnaise, Mustard, " +
            "Olive oil, Oyster sauce, Paprika, Peanut butter, Pepper, Plain flour, Salt, Self-raising flour, " +
            "Sesame oil, Soy sauce, Spices, Spray oil, Stock, Sugar, Sweet chilli sauce, Tomato paste, Tomato sauce, " +
            "Vanilla essence, Vegetable oil, Vinegar, Yeast")
        add("tins_packets", "Baked beans, Basmati rice, Cereal, Chickpeas, Couscous, Egg noodles, Instant noodles, " +
            "Kidney beans, Lasagne sheets, Lentils, Long life milk, Muesli, Pasta, Pasta sauce, Quinoa, Rice, Rice noodles, " +
            "Rolled oats, Spaghetti, Taco kit, Tinned corn, Tinned fruit, Tinned soup, Tinned tomatoes, Tinned tuna")
        add("munchies", "Biscuits, Chewing gum, Chips, Chocolate, Corn chips, Crackers, Dark chocolate, Dried fruit, " +
            "Licorice, Lollies, Mints, Muesli bars, Nuts, Popcorn, Pretzels, Rice cakes, Rice crackers, Sultanas, Trail mix")
        add("drinks", "Apple juice, Bottled water, Coffee beans, Coffee pods, Cordial, Energy drinks, Ground coffee, " +
            "Herbal tea, Hot chocolate, Iced coffee, Instant coffee, Juice, Kombucha, Lemonade, Mineral water, " +
            "Orange juice, Soft drink, Sparkling water, Sports drinks, Tea bags")
        add("household", "Air freshener, Batteries, Bin bags, Bleach, Candles, Cling wrap, Dishwasher tablets, " +
            "Dishwashing liquid, Fabric softener, Fly spray, Foil, Freezer bags, Glass cleaner, Insect repellent, " +
            "Laundry liquid, Light globes, Matches, Paper towel, Pegs, Rubber gloves, Sandwich bags, Serviettes, " +
            "Sponges, Steel wool, Surface spray, Tissues, Toilet cleaner, Toilet paper, Washing powder")
        add("health_beauty", "Antiseptic cream, Bandaids, Body wash, Conditioner, Contact lens solution, Cotton buds, " +
            "Dental floss, Deodorant, Face wash, Hair ties, Hand wash, Ibuprofen, Lip balm, Moisturiser, Mouthwash, " +
            "Pads, Paracetamol, Razors, Shampoo, Shaving cream, Soap, Sunscreen, Tampons, Throat lozenges, " +
            "Toothbrush, Toothpaste, Vitamins")
        add("baby_pets", "Baby food, Baby formula, Baby wash, Baby wipes, Bird seed, Cat food, Cat litter, Dog food, " +
            "Dog treats, Fish food, Flea treatment, Nappies, Nappy bags")
    }.distinctBy { nameKey(it.second) }
}
