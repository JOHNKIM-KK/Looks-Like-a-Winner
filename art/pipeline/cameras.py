"""Camera sets copied from public/horses/horses.json (sets.*.camera_elevation_deg / angles[].yaw_deg)."""
SETS = {
    'straight': dict(elev=24, yaws=[-30, -15, 0, 15, 30]),
    'corner': dict(elev=9, yaws=[0, 20, 40]),
    # The giant is seen from the horses' wide views (yaw -90..75) as much as from the straight ones. Six yaws, 30 degrees
    # apart and offset by 15, hit the two most common views (wide a1 = -75, wide a6 = 75) and stay within 15 degrees of any bucket.
    'giant': dict(elev=24, yaws=[-75, -45, -15, 15, 45, 75]),
}
