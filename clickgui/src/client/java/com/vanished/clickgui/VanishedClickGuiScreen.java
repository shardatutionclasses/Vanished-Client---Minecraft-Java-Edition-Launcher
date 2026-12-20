package com.vanished.clickgui;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

public final class VanishedClickGuiScreen extends Screen {
    private static final int PURPLE = 0xFF9B5CFF;
    private static final int PANEL = 0xF0181024;
    private static final int CARD = 0xFF211632;
    private static final int MUTED = 0xFFB9A9C9;

    private boolean pvpHud = true;
    private boolean fpsBoost = true;
    private boolean crosshair = true;
    private boolean cpsCounter = true;
    private String activeTab = "COMBAT";

    public VanishedClickGuiScreen() {
        super(Component.literal("Vanished Client"));
    }

    @Override
    protected void init() {
        int center = this.width / 2;
        int left = center - 190;
        int top = this.height / 2 - 130;

        addRenderableWidget(Button.builder(Component.literal("COMBAT"), b -> activeTab = "COMBAT")
            .bounds(left + 18, top + 54, 92, 22).build());
        addRenderableWidget(Button.builder(Component.literal("VISUALS"), b -> activeTab = "VISUALS")
            .bounds(left + 116, top + 54, 92, 22).build());
        addRenderableWidget(Button.builder(Component.literal("PERFORMANCE"), b -> activeTab = "PERFORMANCE")
            .bounds(left + 214, top + 54, 132, 22).build());

        addRenderableWidget(Button.builder(toggle("PvP HUD", pvpHud), b -> {
            pvpHud = !pvpHud; rebuildWidgets();
        }).bounds(left + 26, top + 104, 330, 28).build());
        addRenderableWidget(Button.builder(toggle("CPS Counter", cpsCounter), b -> {
            cpsCounter = !cpsCounter; rebuildWidgets();
        }).bounds(left + 26, top + 140, 330, 28).build());
        addRenderableWidget(Button.builder(toggle("Custom Crosshair", crosshair), b -> {
            crosshair = !crosshair; rebuildWidgets();
        }).bounds(left + 26, top + 176, 330, 28).build());
        addRenderableWidget(Button.builder(toggle("FPS Boost Profile", fpsBoost), b -> {
            fpsBoost = !fpsBoost; rebuildWidgets();
        }).bounds(left + 26, top + 212, 330, 28).build());
        addRenderableWidget(Button.builder(Component.literal("CLOSE  •  RIGHT SHIFT"), b -> onClose())
            .bounds(center - 90, top + 260, 180, 24).build());
    }

    private Component toggle(String name, boolean enabled) {
        return Component.literal(name + "                                      " + (enabled ? "ON" : "OFF"));
    }

    @Override
    public void render(GuiGraphics graphics, int mouseX, int mouseY, float partialTick) {
        renderBackground(graphics, mouseX, mouseY, partialTick);
        int center = this.width / 2;
        int left = center - 190;
        int top = this.height / 2 - 130;
        graphics.fill(0, 0, this.width, this.height, 0x9906000D);
        graphics.fill(left, top, left + 380, top + 300, PANEL);
        graphics.fill(left, top, left + 380, top + 3, PURPLE);
        graphics.drawString(font, "VANISHED CLIENT", left + 20, top + 17, 0xFFFFFFFF, false);
        graphics.drawString(font, "CLICK GUI  /  RIGHT SHIFT", left + 20, top + 34, MUTED, false);
        graphics.drawString(font, activeTab + " MODULES", left + 24, top + 88, PURPLE, false);
        super.render(graphics, mouseX, mouseY, partialTick);
        graphics.drawCenteredString(font, "Client-side menu • No server installation required", center, top + 287, MUTED);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }
}
