"""Build canonical menu records from Main_menu.csv."""
import csv
import json
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSV_PATH = os.path.join(BASE, "Main_menu.csv")
CATS = {
    "Quickbites": ("Quick Bites", "🍟"), "burgers": ("Burgers", "🍔"),
    "sandwichies": ("Sandwiches", "🥪"), "soups": ("Soups", "🥣"),
    "staters": ("Starters", "🍗"), "biryani": ("Biryani", "🍛"),
    "curries": ("Curries", "🍛"), "fried rice": ("Fried Rice", "🍚"),
    "noodles": ("Noodles", "🍜"), "pizza": ("Pizza", "🍕"),
    "deserts": ("Desserts", "🍰"), "milkshakes": ("Milkshakes", "🥤"),
    "mocktails": ("Mocktails", "🍹"),
    "cakes": ("Cakes", "🎂"),
}

def main():
    menu = {}
    with open(CSV_PATH, encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if not reader.fieldnames or not {"Name", "Price", "Category"} <= set(reader.fieldnames):
            raise ValueError("CSV needs Name, Price, and Category columns")
        size_columns = [name for name in reader.fieldnames if name.lower().startswith("size_")]
        for row in reader:
            name = " ".join((row.get("Name") or "").split())
            raw_category = (row.get("Category") or "").strip()
            if not name or not raw_category:
                continue
            category, emoji = CATS[raw_category]
            sizes = []
            for order, column in enumerate(size_columns):
                value = (row.get(column) or "").strip()
                if value:
                    sizes.append({"name": column[5:].replace("_", " "), "price": value, "display_order": order, "is_default": not sizes})
            addons = []
            for entry in (row.get("Addons") or "").split(";"):
                if not entry.strip():
                    continue
                label, separator, price = entry.partition(":")
                if not separator:
                    raise ValueError(f"Invalid add-on {entry!r} for {name}; use Name:Price")
                addons.append({"name": label.strip(), "price": price.strip()})
            item = {"name": name, "description": (row.get("Description") or "").strip(), "price": row["Price"].strip(),
                    "emoji": emoji, "tag": "", "sizes": sizes, "addons": addons}
            menu.setdefault(category, []).append(item)
    output = os.path.join(BASE, "app", "menu_data.py")
    with open(output, "w", encoding="utf-8") as target:
        target.write('"""Generated from Main_menu.csv; edit the CSV and rebuild."""\n')
        target.write("MENU_DATA = " + repr(menu) + "\n\nTEAM_DATA = []\n")
    print(f"app/menu_data.py: {sum(map(len, menu.values()))} items in {len(menu)} categories")

if __name__ == "__main__":
    main()
