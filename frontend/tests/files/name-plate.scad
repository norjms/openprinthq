/* [Size] */
// Width in mm
width = 70; // [40:5:150]
// Height in mm
depth = 26; // [15:60]
// Thickness in mm
thick = 3; // [1:0.5:8]
/* [Text] */
// Name on the plate
name = "Ada"; //16
// Letters
style = "raised"; // [raised:Raised, cut:Cut in]
/* [Hanging] */
// Holes to hang it
holes = true;
/* [Hidden] */
$fn = 32;
module corner() { translate([4, 4]) circle(4); }
difference() {
  linear_extrude(thick) hull() for (x = [0, width - 8], y = [0, depth - 8]) translate([x, y]) corner();
  if (holes) for (x = [6, width - 6]) translate([x, depth / 2, -1]) cylinder(d = 4, h = thick + 2);
  if (style == "cut") translate([width / 2, depth / 2, thick - 1]) linear_extrude(2) text(name, size = depth / 2.2, halign = "center", valign = "center");
}
if (style == "raised") translate([width / 2, depth / 2, thick]) linear_extrude(1.5) text(name, size = depth / 2.2, halign = "center", valign = "center");
